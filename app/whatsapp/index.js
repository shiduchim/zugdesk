// ZugDesk WhatsApp function: sits between Meta's WhatsApp Cloud API and the ZugDesk app.
// Runs as a Google Cloud Run function (Node.js 22). Entry point: zugdeskWhatsapp
// How to deploy: spec/whatsapp/setup.md. Nothing secret is in this file: the token, the app secret and the
// ZugDesk key are settings of the function (WA_TOKEN, WA_APP_SECRET, WA_VERIFY_TOKEN, WA_PHONE_ID, APP_KEY, BUCKET).
//
//   Meta  -> GET/POST /webhook        new messages and ticks (checked with X-Hub-Signature-256)
//   App   -> /api/...                 every call carries the header X-ZugDesk-Key
//            GET  /api/ping           is everything set up (add ?check=1 to also ask Meta about the number)
//            GET  /api/since?cursor=N messages added or changed after N (the app keeps N)
//            POST /api/send           send a text, a template or an uploaded file
//            POST /api/upload         a file to send (raw body; ?name=&mime=)
//            POST /api/read           blue ticks for the sender
//            GET  /api/media?id=      a received or sent file
//            POST /api/delete         erase messages and their files from the owner's storage (not from the other person's phone)
//            GET/POST /api/drive      profile files waiting to be copied to Drive (the owner's Apps Script, stage O4)
'use strict';
const crypto = require('crypto');

const VERSION = 1; // the app checks this (js/wa.js FUNCTION_VERSION)
const MEDIA_TYPES = ['image', 'video', 'audio', 'document', 'sticker'];
const SEND_MEDIA = ['image', 'video', 'audio', 'document'];
const RANK = { sending: 0, retry: 0, sent: 1, delivered: 2, read: 3 };
const WEBHOOK_MEDIA_MS = 8000;   // files fetched inside one webhook, all together; the rest is fetched when the app first asks
const SEND_TIMEOUT_MS = 20000;   // Meta did not answer a send in time: it may or may not have gone out
const SENDING_FRESH_MS = 45000;  // a send still running: a second try of the same message waits

// Meta was never reached (no address, no connection): safe to send again. Any other cut-off may have gone out.
const NEVER_LEFT = ['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ENETUNREACH', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT'];

const sha = (algo, s) => crypto.createHash(algo).update(s).digest('hex');
function sameText(a, b) { // compare without leaking where they differ
  const x = crypto.createHash('sha256').update(String(a)).digest(), y = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
}
const iso = (sec) => new Date((Number(sec) || Date.now() / 1000) * 1000).toISOString();
const cleanMime = (m) => String(m || '').split(';')[0].trim().toLowerCase();
const digits = (s) => String(s || '').replace(/\D/g, '');

function makeHandler(deps) {
  const { db, files } = deps;
  const env = deps.env || process.env;
  const doFetch = deps.fetch || fetch;
  const now = deps.now || (() => new Date());
  const graphUrl = (path) => `${env.GRAPH_BASE || 'https://graph.facebook.com'}/${env.GRAPH_VERSION || 'v26.0'}/${path}`;
  const auth = () => ({ Authorization: 'Bearer ' + env.WA_TOKEN });

  // One call to Meta. Returns { ok, status, data }. Throws only when Meta could not be reached.
  async function graph(path, { method = 'GET', json, form, signal } = {}) {
    const res = await doFetch(graphUrl(path), {
      method, signal,
      headers: json ? { ...auth(), 'Content-Type': 'application/json' } : auth(),
      body: json ? JSON.stringify(json) : form,
    });
    let data = null;
    try { data = await res.json(); } catch { data = null; }
    return { ok: res.ok, status: res.status, data };
  }
  const metaError = (r) => {
    const e = (r.data && r.data.error) || {};
    return { code: e.code || r.status, title: String(e.error_user_title || e.message || 'Meta refused the message').slice(0, 300), detail: String((e.error_data && e.error_data.details) || e.error_user_msg || '').slice(0, 300) };
  };

  // ---------- files ----------
  // Fetch a received file from Meta into the bucket. Returns the media part to save, or null when it did not work.
  async function fetchMedia(msg, ms) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), ms);
    try {
      const info = await graph(msg.media.metaId, { signal: ctl.signal });
      if (!info.ok || !info.data || !info.data.url) return null;
      const res = await doFetch(info.data.url, { headers: auth(), signal: ctl.signal });
      if (!res.ok || !res.body) return null;
      const mime = msg.media.mime || cleanMime(info.data.mime_type) || 'application/octet-stream';
      const size = await files.put(msg.media.key, res.body, mime);
      return { ...msg.media, mime, size: size || Number(info.data.file_size) || 0, stored: true };
    } catch (e) {
      return null;
    } finally { clearTimeout(timer); }
  }
  async function storeMedia(msg, ms) {
    const media = await fetchMedia(msg, ms);
    if (!media) return msg;
    return (await db.update(msg.id, (cur) => cur && !cur.deleted ? { ...cur, media: { ...cur.media, ...media } } : null)) || msg;
  }

  // ---------- from Meta ----------
  function readMessage(m, names) {
    // The sender: a phone number (wa_id) or, for people who hide their number, Meta's user id.
    const phone = digits(m.from);
    const user = m.from_user_id || m.user_id || '';
    if (!m.id || (!phone && !user)) return null;
    const chat = phone || 'u:' + user;
    const type = MEDIA_TYPES.includes(m.type) ? m.type : ['text', 'contacts', 'location', 'reaction'].includes(m.type) ? m.type : (m.type === 'button' || m.type === 'interactive') ? 'text' : 'other';
    const id = 'wam_' + sha('sha1', m.id).slice(0, 24);
    const out = { id, wamid: m.id, chat, dir: 'in', at: iso(m.timestamp), type, text: '', status: 'received', name: names.get(chat) || '' };
    if (m.type === 'text') out.text = (m.text && m.text.body) || '';
    else if (m.type === 'button') out.text = (m.button && m.button.text) || '';
    else if (m.type === 'interactive') { const i = m.interactive || {}; out.text = (i.button_reply && i.button_reply.title) || (i.list_reply && i.list_reply.title) || ''; }
    else if (type === 'contacts') {
      out.contacts = (m.contacts || []).map((c) => ({
        name: (c.name && (c.name.formatted_name || [c.name.first_name, c.name.last_name].filter(Boolean).join(' '))) || '',
        org: (c.org && c.org.company) || '',
        phones: (c.phones || []).map((p) => ({ number: digits(p.wa_id || p.phone), type: p.type || '' })).filter((p) => p.number),
      }));
    } else if (type === 'location') {
      const l = m.location || {};
      out.location = { lat: l.latitude, lng: l.longitude, name: l.name || '', address: l.address || '' };
      out.text = [l.name, l.address].filter(Boolean).join(', ');
    } else if (type === 'reaction') {
      out.reaction = { wamid: (m.reaction && m.reaction.message_id) || '', emoji: (m.reaction && m.reaction.emoji) || '' };
    } else if (MEDIA_TYPES.includes(type)) {
      const f = m[type] || {};
      out.text = f.caption || '';
      out.media = { key: 'wa/' + id, metaId: f.id || '', mime: cleanMime(f.mime_type), name: f.filename || '', size: 0, stored: false, voice: !!f.voice };
      if (type === 'document' || type === 'image') out.drive = 'wait'; // a possible profile: copied to the Drive folder (O4)
    } else out.sub = String(m.type || '');
    if (m.context) {
      if (m.context.id) out.replyTo = m.context.id;
      if (m.context.forwarded || m.context.frequently_forwarded) out.forwarded = true;
    }
    return out;
  }

  async function onMessage(m, names, until) {
    const msg = readMessage(m, names);
    if (!msg) return;
    const saved = await db.update(msg.id, (cur) => cur ? null : msg); // Meta sends again when unsure: keep the first
    const left = until - Date.now(); // Meta must get its answer quickly, so all files together share one short time
    if (saved && saved.media && saved.media.metaId && left > 1000) await storeMedia(saved, left);
  }

  function applyStatus(cur, s) {
    if (!cur || cur.deleted || cur.dir !== 'out') return null;
    const st = String(s.status || '');
    const at = iso(s.timestamp);
    if (st === 'failed') {
      if ((RANK[cur.status] || 0) >= RANK.delivered || cur.status === 'failed') return null;
      const e = (s.errors && s.errors[0]) || {};
      return { ...cur, status: 'failed', statusAt: at, error: { code: e.code || 0, title: String(e.title || e.message || 'Not delivered').slice(0, 300), detail: String((e.error_data && e.error_data.details) || '').slice(0, 300) } };
    }
    if (!(st in RANK) || RANK[st] <= (RANK[cur.status] || 0) || cur.status === 'failed') return null;
    const next = { ...cur, status: st, statusAt: at };
    if (s.pricing) next.pricing = { billable: !!s.pricing.billable, category: s.pricing.category || '' };
    return next;
  }
  async function onStatus(s) {
    if (!s || !s.id) return;
    const cur = await db.byWamid(s.id);
    if (!cur) { // the tick came before our own "sent" was written: kept for a moment
      await db.stash(s.id, s);
      const now2 = await db.byWamid(s.id); // "sent" may have been written just now, after send() looked: apply it here
      if (now2) for (const x of await db.unstash(s.id)) await db.update(now2.id, (c) => applyStatus(c, x));
      return;
    }
    await db.update(cur.id, (c) => applyStatus(c, s));
  }

  async function webhook(req, res) {
    if (req.method === 'GET') { // Meta checks the address once, when the owner saves it
      const q = req.query || {};
      const ok = env.WA_VERIFY_TOKEN && q['hub.mode'] === 'subscribe' && sameText(q['hub.verify_token'] || '', env.WA_VERIFY_TOKEN);
      return ok ? res.status(200).send(String(q['hub.challenge'] || '')) : res.status(403).send('no');
    }
    if (req.method !== 'POST') return res.status(405).send('no');
    const raw = req.rawBody || Buffer.from('');
    const want = 'sha256=' + crypto.createHmac('sha256', String(env.WA_APP_SECRET || '')).update(raw).digest('hex');
    if (!env.WA_APP_SECRET || !sameText(req.headers['x-hub-signature-256'] || '', want)) return res.status(401).send('bad signature');
    let body = req.body;
    if (!body || typeof body !== 'object' || Buffer.isBuffer(body)) { try { body = JSON.parse(raw.toString('utf8')); } catch { body = {}; } }
    if (body.object !== 'whatsapp_business_account') return res.status(200).send('ok');
    const until = Date.now() + WEBHOOK_MEDIA_MS;
    for (const entry of body.entry || []) for (const change of entry.changes || []) {
      const v = change.value || {};
      if (change.field !== 'messages') continue;
      if (env.WA_PHONE_ID && v.metadata && v.metadata.phone_number_id && String(v.metadata.phone_number_id) !== String(env.WA_PHONE_ID)) continue;
      const names = new Map();
      for (const c of v.contacts || []) {
        const n = (c.profile && c.profile.name) || '';
        if (c.wa_id) names.set(digits(c.wa_id), n);
        if (c.user_id) names.set('u:' + c.user_id, n);
      }
      for (const m of v.messages || []) await onMessage(m, names, until);
      for (const s of v.statuses || []) await onStatus(s);
    }
    return res.status(200).send('ok'); // an error above answers 500, and Meta sends the same thing again later
  }

  // ---------- from the app ----------
  const bad = (res, error, status = 400, extra = {}) => res.status(status).json({ ok: false, error, version: VERSION, ...extra });

  async function ping(req, res) {
    const ready = { token: !!env.WA_TOKEN, secret: !!env.WA_APP_SECRET, verify: !!env.WA_VERIFY_TOKEN, phone: !!env.WA_PHONE_ID, bucket: !!env.BUCKET };
    const out = { ok: true, version: VERSION, ready };
    if ((req.query || {}).check && ready.token && ready.phone) {
      try {
        const r = await graph(`${env.WA_PHONE_ID}?fields=display_phone_number,verified_name,quality_rating`);
        if (r.ok) out.number = { number: '00' + digits(r.data.display_phone_number), name: r.data.verified_name || '', quality: r.data.quality_rating || '' };
        else out.meta = metaError(r);
      } catch { out.meta = { code: 0, title: 'Meta could not be reached', detail: '' }; }
    }
    return res.status(200).json(out);
  }

  async function since(req, res) {
    const q = req.query || {};
    const cursor = Math.max(0, parseInt(q.cursor, 10) || 0);
    const limit = Math.min(500, Math.max(1, parseInt(q.limit, 10) || 200));
    const items = await db.since(cursor, limit);
    // top: the newest number there is. An app that holds a higher one is talking to a new, empty database and starts again.
    return res.status(200).json({ ok: true, version: VERSION, items, cursor: items.length ? items[items.length - 1].seq : cursor, more: items.length === limit, top: await db.top() });
  }

  function buildPayload(b, media) {
    const to = String(b.to || '');
    const p = { messaging_product: 'whatsapp', recipient_type: 'individual' };
    if (to.startsWith('u:')) p.recipient = to.slice(2); else p.to = digits(to); // "u:" = a person known only by Meta's user id
    if (b.replyTo) p.context = { message_id: String(b.replyTo) };
    if (b.type === 'text') { p.type = 'text'; p.text = { body: String(b.text || ''), preview_url: /https?:\/\//i.test(b.text || '') }; }
    else if (b.type === 'template') {
      const t = b.template || {};
      const params = Array.isArray(t.params) ? t.params : [];
      p.type = 'template';
      p.template = { name: String(t.name || ''), language: { code: String(t.lang || 'en') } };
      if (params.length) p.template.components = [{ type: 'body', parameters: params.map((x) => ({ type: 'text', text: String(x) })) }];
    } else {
      p.type = b.type;
      p[b.type] = { id: media.metaId };
      if (b.text && b.type !== 'audio') p[b.type].caption = String(b.text);
      if (b.type === 'document' && media.name) p.document.filename = media.name;
    }
    return p;
  }

  async function send(req, res) {
    const b = req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body) ? req.body : {};
    const id = String(b.id || '');
    const to = String(b.to || '');
    if (!/^wam_[\w-]{6,64}$/.test(id)) return bad(res, 'bad', 400, { detail: 'id' });
    if (!(to.startsWith('u:') ? to.length > 2 : digits(to).length >= 7)) return bad(res, 'bad', 400, { detail: 'to' });
    if (b.type === 'text' ? !String(b.text || '').trim() : b.type === 'template' ? !(b.template && b.template.name) : !SEND_MEDIA.includes(b.type)) return bad(res, 'bad', 400, { detail: 'type' });
    if (!env.WA_TOKEN || !env.WA_PHONE_ID) return bad(res, 'setup', 503);
    let media = null;
    if (SEND_MEDIA.includes(b.type)) {
      const m = b.media || {};
      if (!m.metaId || !/^wa\/up_[\w-]+$/.test(String(m.key || ''))) return bad(res, 'bad', 400, { detail: 'media' });
      media = { key: m.key, metaId: String(m.metaId), mime: cleanMime(m.mime), name: String(m.name || '').slice(0, 200), size: Number(m.size) || 0, stored: true };
    }
    const t = now();
    const sentAt = /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(String(b.at || '')) && Math.abs(new Date(b.at) - t) < 7 * 86400000 ? String(b.at) : t.toISOString(); // the time the owner wrote it
    // Write it down first, so the same message asked twice (bad internet) is sent to Meta once.
    let state = 'go';
    await db.update(id, (cur) => {
      if (cur && (cur.wamid || cur.deleted || cur.status === 'failed')) { state = 'done'; return null; }
      if (cur && cur.status === 'sending' && t - new Date(cur.tryAt || 0) < SENDING_FRESH_MS) { state = 'busy'; return null; }
      return {
        id, chat: to.startsWith('u:') ? to : digits(to), dir: 'out', at: (cur && cur.at) || sentAt, type: b.type, text: String(b.text || ''),
        status: 'sending', tryAt: t.toISOString(), ...(media ? { media } : {}), ...(b.replyTo ? { replyTo: String(b.replyTo) } : {}),
        ...(b.type === 'template' ? { template: { name: String(b.template.name), lang: String(b.template.lang || 'en') } } : {}),
      };
    });
    if (state === 'done') return res.status(200).json({ ok: true, version: VERSION, item: await db.get(id) });
    if (state === 'busy') return bad(res, 'busy', 409);
    let r;
    try { r = await graph(`${env.WA_PHONE_ID}/messages`, { method: 'POST', json: buildPayload(b, media), signal: AbortSignal.timeout(SEND_TIMEOUT_MS) }); }
    catch (e) {
      r = null;
      if (!NEVER_LEFT.includes((e && ((e.cause && e.cause.code) || e.code)) || '')) { // asked, but no answer: it may have gone out. Never send it again by itself.
        const item = await db.update(id, (cur) => cur && !cur.wamid ? { ...cur, status: 'failed', statusAt: now().toISOString(), error: { code: 0, title: 'WhatsApp did not answer in time', detail: 'It may have been sent. Check with the person before sending it again.' } } : null);
        return res.status(200).json({ ok: true, version: VERSION, item: item || await db.get(id) });
      }
    }
    if (!r || r.status >= 500 || r.status === 429) { // Meta not reachable or busy: nothing was sent, the app tries again later
      await db.update(id, (cur) => cur && !cur.wamid ? { ...cur, status: 'retry' } : null);
      return bad(res, 'meta', 502, r ? { meta: metaError(r) } : {});
    }
    const wamid = r.ok && r.data && r.data.messages && r.data.messages[0] && r.data.messages[0].id;
    // Meta took it: this must be written down, or the app would send it again. Try a few times.
    let item = null;
    for (let i = 0; ; i++) {
      try {
        item = await db.update(id, (cur) => !cur ? null : wamid
          ? { ...cur, wamid, status: 'sent', statusAt: now().toISOString() }
          : { ...cur, status: 'failed', statusAt: now().toISOString(), error: metaError(r) });
        break;
      } catch (e) { if (i >= 3) throw e; await new Promise((ok) => setTimeout(ok, 500 * (i + 1))); }
    }
    if (wamid) for (const s of await db.unstash(wamid)) item = (await db.update(id, (c) => applyStatus(c, s))) || item;
    return res.status(200).json({ ok: true, version: VERSION, item });
  }

  async function upload(req, res) {
    const q = req.query || {};
    const body = Buffer.isBuffer(req.body) && req.body.length ? req.body : req.rawBody;
    if (!body || !body.length) return bad(res, 'bad', 400, { detail: 'empty' });
    if (!env.WA_TOKEN || !env.WA_PHONE_ID || !env.BUCKET) return bad(res, 'setup', 503);
    const mime = cleanMime(q.mime) || 'application/octet-stream';
    const name = String(q.name || 'file').replace(/[\\/\u0000-\u001f]/g, ' ').slice(0, 200);
    const key = 'wa/up_' + crypto.randomBytes(12).toString('hex');
    await files.put(key, body, mime);
    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('type', mime);
    form.append('file', new Blob([body], { type: mime }), name);
    let r;
    try { r = await graph(`${env.WA_PHONE_ID}/media`, { method: 'POST', form }); } catch { r = null; }
    if (!r || r.status >= 500 || r.status === 429) return bad(res, 'meta', 502); // busy: the phone keeps the file and tries again
    if (!r.ok || !r.data || !r.data.id) return bad(res, 'refused', 422, { meta: metaError(r) });
    return res.status(200).json({ ok: true, version: VERSION, media: { key, metaId: String(r.data.id), mime, name, size: body.length } });
  }

  async function read(req, res) {
    const msg = await db.get(String((req.body && req.body.id) || ''));
    if (!msg || msg.dir !== 'in' || !msg.wamid) return bad(res, 'bad', 400, { detail: 'id' });
    let r;
    try { r = await graph(`${env.WA_PHONE_ID}/messages`, { method: 'POST', json: { messaging_product: 'whatsapp', status: 'read', message_id: msg.wamid } }); } catch { r = null; }
    if (!r) return bad(res, 'meta', 502);
    return res.status(200).json({ ok: true, version: VERSION, done: r.ok });
  }

  async function media(req, res) {
    let msg = await db.get(String((req.query || {}).id || ''));
    if (!msg || !msg.media || !msg.media.key) return bad(res, 'none', 404);
    let f = await files.open(msg.media.key);
    if (!f && msg.media.metaId && msg.dir === 'in') { // not fetched yet (big file or a slow moment): fetch it now
      msg = await storeMedia(msg, 240000);
      f = await files.open(msg.media.key);
    }
    if (!f) return bad(res, 'gone', 404);
    res.set('Content-Type', msg.media.mime || f.mime || 'application/octet-stream');
    // No Content-Length: the file goes in parts, so files over 32 MB pass Cloud Run's limit.
    res.set('Cache-Control', 'private, max-age=86400');
    res.status(200);
    await new Promise((resolve, reject) => { f.stream.on('error', reject); res.on('finish', resolve); res.on('close', resolve); f.stream.pipe(res); });
  }

  // Erase for good: the words, the name and the file go. An empty marker stays, so every device learns to erase its
  // copy too, and Meta sending the same message again does not bring it back.
  async function erase(req, res) {
    const ids = Array.isArray(req.body && req.body.ids) ? [...new Set(req.body.ids.map(String))] : [];
    if (!ids.length || ids.length > 100) return bad(res, 'bad', 400, { detail: 'ids' });
    let done = 0;
    for (const id of ids) {
      const msg = await db.get(id);
      if (!msg || msg.deleted) continue;
      if (msg.media && msg.media.key) await files.remove(msg.media.key); // the file first: if this fails, the message stays and can be tried again
      const gone = await db.update(id, (cur) => cur && !cur.deleted ? { id, chat: cur.chat, dir: cur.dir, at: cur.at, type: 'other', deleted: true, ...(cur.wamid ? { wamid: cur.wamid } : {}) } : null);
      if (gone) done++;
    }
    return res.status(200).json({ ok: true, version: VERSION, done });
  }

  async function drive(req, res) {
    if (req.method === 'POST') {
      const done = Array.isArray(req.body && req.body.done) ? req.body.done.slice(0, 100) : [];
      for (const id of done) await db.update(String(id), (cur) => cur && cur.drive === 'wait' ? { ...cur, drive: 'done' } : null);
      return res.status(200).json({ ok: true, version: VERSION, done: done.length });
    }
    const items = (await db.driveWaiting(20)).map((m) => ({ id: m.id, at: m.at, from: m.chat.startsWith('u:') ? '' : '00' + m.chat, name: m.name || '', text: m.text || '', file: (m.media && m.media.name) || '', mime: (m.media && m.media.mime) || '' }));
    return res.status(200).json({ ok: true, version: VERSION, items });
  }

  const API = { 'GET /api/ping': ping, 'GET /api/since': since, 'POST /api/send': send, 'POST /api/upload': upload, 'POST /api/read': read, 'GET /api/media': media, 'POST /api/delete': erase, 'GET /api/drive': drive, 'POST /api/drive': drive };

  return async function handler(req, res) {
    try {
      const path = String(req.path || '/').replace(/\/+$/, '') || '/';
      if (path === '/webhook') return await webhook(req, res);
      // The app runs on another address, so the browser asks first (CORS). The key is what protects the calls.
      res.set('Access-Control-Allow-Origin', '*');
      res.set('Access-Control-Allow-Headers', 'content-type, x-zugdesk-key');
      res.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.set('Access-Control-Max-Age', '3600');
      res.set('Cache-Control', 'no-store');
      if (req.method === 'OPTIONS') return res.status(204).send('');
      if (!path.startsWith('/api/')) return res.status(404).send('ZugDesk WhatsApp');
      if (String(env.APP_KEY || '').length < 32) return bad(res, 'setup', 503);
      if (!sameText(req.headers['x-zugdesk-key'] || '', env.APP_KEY)) return bad(res, 'key', 401);
      const fn = API[req.method + ' ' + path];
      if (!fn) return bad(res, 'unknown', 404);
      return await fn(req, res);
    } catch (e) {
      console.error('zugdesk-whatsapp', e && e.stack ? e.stack : e);
      if (!res.headersSent) res.status(500).json({ ok: false, error: 'server', version: VERSION });
    }
  };
}

// ---------- Google's database and file storage (the real ones) ----------
function realDeps() {
  const { Firestore, FieldValue } = require('@google-cloud/firestore');
  const { Storage } = require('@google-cloud/storage');
  const { Readable, Transform } = require('stream');
  const { pipeline } = require('stream/promises');
  const fs = new Firestore({ ignoreUndefinedProperties: true });
  const msgs = fs.collection('wa_messages');
  const counter = fs.collection('wa_meta').doc('counter');
  const wait = fs.collection('wa_status_wait');
  const storage = new Storage();
  const file = (key) => storage.bucket(process.env.BUCKET).file(key);
  const rows = (snap) => snap.docs.map((d) => d.data());
  const db = {
    async get(id) { if (!id) return null; const d = await msgs.doc(id).get(); return d.exists ? d.data() : null; },
    // The only way a message is written. Each write takes the next number (seq) in the same step,
    // so the app, which asks "what came after N", never misses one.
    update(id, fn) {
      return fs.runTransaction(async (tx) => {
        const ref = msgs.doc(id);
        const c = await tx.get(counter);
        const d = await tx.get(ref);
        const next = fn(d.exists ? d.data() : null);
        if (!next) return null;
        const seq = ((c.exists && c.data().seq) || 0) + 1;
        const out = { ...next, id, seq };
        tx.set(counter, { seq });
        tx.set(ref, out);
        return out;
      });
    },
    async top() { const c = await counter.get(); return (c.exists && c.data().seq) || 0; },
    async byWamid(wamid) { const s = await msgs.where('wamid', '==', wamid).limit(1).get(); return s.empty ? null : s.docs[0].data(); },
    async since(cursor, limit) { return rows(await msgs.where('seq', '>', cursor).orderBy('seq').limit(limit).get()); },
    async driveWaiting(limit) { return rows(await msgs.where('drive', '==', 'wait').limit(limit).get()); },
    async stash(wamid, s) { await wait.doc(sha('sha1', wamid)).set({ at: new Date().toISOString(), list: FieldValue.arrayUnion(JSON.stringify(s)) }, { merge: true }); },
    async unstash(wamid) { // read and delete together, so a tick stashed at the same moment is not lost
      const ref = wait.doc(sha('sha1', wamid));
      return fs.runTransaction(async (tx) => {
        const d = await tx.get(ref);
        if (!d.exists) return [];
        tx.delete(ref);
        return (d.data().list || []).map((x) => JSON.parse(x));
      });
    },
  };
  const files = {
    async put(key, body, mime) {
      const f = file(key);
      if (Buffer.isBuffer(body)) { await f.save(body, { contentType: mime, resumable: false }); return body.length; }
      let size = 0;
      const count = new Transform({ transform(chunk, enc, cb) { size += chunk.length; cb(null, chunk); } });
      await pipeline(Readable.fromWeb(body), count, f.createWriteStream({ contentType: mime, resumable: false }));
      return size;
    },
    async remove(key) { await file(key).delete({ ignoreNotFound: true }); },
    async open(key) {
      const f = file(key);
      const [exists] = await f.exists();
      if (!exists) return null;
      const [meta] = await f.getMetadata();
      return { stream: f.createReadStream(), size: Number(meta.size) || 0, mime: meta.contentType || '' };
    },
  };
  return { db, files };
}

let live = null;
exports.zugdeskWhatsapp = (req, res) => { live = live || makeHandler(realDeps()); return live(req, res); };
exports.makeHandler = makeHandler; // for the tests (tests/whatsapp)
exports.realDeps = realDeps;
exports.VERSION = VERSION;
