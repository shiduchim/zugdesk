// WhatsApp inside ZugDesk (F2): the phone's side. Talks only to the owner's own function (app/whatsapp/index.js),
// never to Meta. Off by default; off = no request outside the app's own address. Single Mode only for now.
//   pull()   asks the function "what came after number N" and saves it (messages, ticks, files' details)
//   send()   keeps the message on the phone first (status "queued"), then hands it to the function;
//            with no internet it stays queued and goes out when the phone is online again
// Records: store.waMessages (one per message) and store.waChats (only what the owner set for a chat: read up to …).
// The chat list is worked out from the messages each time, so there is no second copy to keep right.
// Plan and record shapes: spec/whatsapp/plan.md.
import * as store from './store.js';
import { isShadchan } from './mode.js';
import { route } from './wa-route.js';

export const FUNCTION_VERSION = 1; // the version in app/whatsapp/index.js this app expects
export const AVAILABLE = !isShadchan;
const PULL_MS = 60000;                 // while the app is open and showing
const TIMEOUT_MS = 25000;
export const WINDOW_MS = 24 * 3600000; // free replies: 24 hours after their last message
const WINDOW_MARGIN_MS = 2 * 60000;    // stop a little early, so a slow send is not refused by Meta

// ---------- settings (own localStorage entry; never inside a backup file) ----------
// cursor: how far this device has read (each device keeps its own). readTicks: tell the sender their message was read.
// tab: Messages shows in the bottom bar (a sixth place, next to My Profile) while WhatsApp is on (owner's choice, O1).
const DEFAULTS = { on: false, address: '', key: '', cursor: 0, lastAt: null, error: '', readTicks: false, tab: true };
export function getConfig() {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(store.WA_KEY) || '{}') }; }
  catch { return { ...DEFAULTS }; }
}
export function setConfig(patch) {
  const next = { ...getConfig(), ...patch };
  try { localStorage.setItem(store.WA_KEY, JSON.stringify(next)); } catch {}
  tell();
  return next;
}
const hex = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map(b => b.toString(16).padStart(2, '0')).join('');
// Messages in the bottom bar: only while WhatsApp is on and the switch says so.
export function messagesInBar() { const c = getConfig(); return AVAILABLE && c.on && c.tab !== false; }
export function ensureKey() { const c = getConfig(); return c.key || setConfig({ key: hex(32) }).key; }
// The key made on another device (ZugDesk on the computer and on the phone must use the same one).
export function useKey(k) { const key = String(k || '').trim(); if (!/^[0-9a-f]{64}$/i.test(key)) return false; setConfig({ key, error: '' }); return true; }
export function newKey() { return setConfig({ key: hex(32) }).key; }
export const cleanAddress = (s) => String(s || '').trim().replace(/\/+$/, '');
// A Cloud Run address. (A local address is accepted too: the automatic tests use one.)
export const addressLooksRight = (s) => /^https:\/\/[\w-]+(\.[\w-]+)*\.(run\.app|cloudfunctions\.net)$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(cleanAddress(s));

const listeners = new Set();
export function onStatus(fn) { listeners.add(fn); return () => listeners.delete(fn); }
let busy = false;
function tell() { for (const fn of listeners) { try { fn(status()); } catch (e) { console.error(e); } } }
export function status() { return { ...getConfig(), busy }; }

export const MESSAGES = {
  off: 'WhatsApp is switched off (Settings → WhatsApp).',
  noAddress: 'Paste the function address first.',
  unreachable: 'Could not reach your WhatsApp function. Check the address and the internet, then try again.',
  timeout: 'The function took too long to answer. Try again in a minute.',
  key: 'The key does not match. Copy the key again into the function settings (APP_KEY).',
  setup: 'The function is not fully set up yet. Check its settings (steps in the guide).',
  old: 'The function code is old. Copy the new code into the function and deploy it.',
  meta: 'WhatsApp could not be reached right now. It will try again.',
  busy: 'Still sending. It will try again.',
  bad: 'This message could not be sent.',
  refused: 'WhatsApp did not accept this file.',
  server: 'The function reported a problem.',
  offline: 'No internet right now. It will send when the phone is online.',
  window: 'More than 24 hours since their last message: a normal reply cannot be sent. Ask them to message you, or send a template.',
  number: 'This number needs its country code (for example 00972…).',
  empty: 'Nothing to send.',
  long: 'This message is too long for WhatsApp (over 4,096 letters). Send it in two parts.',
  bigPicture: 'This picture is too big for WhatsApp (over 5 MB) and could not be made smaller.',
};
export class WaError extends Error {
  constructor(code, detail = '') { super(detail || code); this.code = code; }
}
const errorText = (e) => (e instanceof WaError && MESSAGES[e.code]) || MESSAGES.server;
const offline = () => typeof navigator !== 'undefined' && navigator.onLine === false;

// One call to the function. opts: { method, query, json, raw (Blob), blob (answer is a file), force (also while switched off) }
async function call(path, { method = 'GET', query = null, json = null, raw = null, blob = false, force = false } = {}) {
  const c = getConfig();
  if (!AVAILABLE || (!c.on && !force)) throw new WaError('off');
  if (!addressLooksRight(c.address)) throw new WaError('noAddress');
  const url = cleanAddress(c.address) + path + (query ? '?' + new URLSearchParams(query) : '');
  const headers = { 'X-ZugDesk-Key': ensureKey() };
  if (json) headers['Content-Type'] = 'application/json';
  if (raw) headers['Content-Type'] = 'application/octet-stream';
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), raw || blob ? TIMEOUT_MS * 6 : TIMEOUT_MS);
  let res;
  try {
    res = await fetch(url, { method, headers, body: json ? JSON.stringify(json) : raw, credentials: 'omit', cache: 'no-store', signal: ctl.signal });
    if (blob && res.ok) return await res.blob();
  } catch (e) {
    throw new WaError(e && e.name === 'AbortError' ? 'timeout' : 'unreachable');
  } finally { clearTimeout(timer); }
  let out = null;
  try { out = await res.json(); } catch { out = null; }
  if (!out || typeof out !== 'object') throw new WaError('unreachable', 'not json');
  if (!out.ok) {
    const code = ['key', 'setup', 'busy', 'meta', 'bad', 'refused'].includes(out.error) ? out.error : 'server';
    throw Object.assign(new WaError(code, String(out.detail || out.error || '')), { meta: out.meta || null });
  }
  return out;
}

// Settings → WhatsApp → "Test the connection" (works before switching on).
export async function testConnection() {
  if (!getConfig().address) return { ok: false, text: MESSAGES.noAddress };
  try {
    const r = await call('/api/ping', { query: { check: 1 }, force: true });
    if ((r.version || 0) < FUNCTION_VERSION) return { ok: false, text: MESSAGES.old };
    const missing = Object.entries(r.ready || {}).filter(([, v]) => !v).map(([k]) => k);
    if (missing.length) return { ok: false, text: MESSAGES.setup + ' Missing: ' + missing.join(', ') + '.', ready: r.ready };
    if (r.meta) return { ok: false, text: 'The function works, but WhatsApp refused it: ' + r.meta.title, ready: r.ready };
    return { ok: true, text: r.number ? `Connected. Number ${r.number.number}${r.number.name ? ' (' + r.number.name + ')' : ''}.` : 'Connected.', number: r.number || null, ready: r.ready };
  } catch (e) { return { ok: false, text: errorText(e) }; }
}

// ---------- chats and numbers ----------
// The function names a chat by the other side's number as Meta gives it ("972501234567"),
// or "u:…" for someone who hides their number. On the phone: id "wac_972501234567", number "00972501234567".
export const chatIdOf = (to) => 'wac_' + String(to).replace(/^u:/, 'u_');
export const toOf = (chatId) => String(chatId || '').replace(/^wac_/, '').replace(/^u_/, 'u:');
export const numberOf = (to) => String(to).startsWith('u:') ? '' : '00' + to;
// A typed number -> chat id, or '' when the country code is missing ("0501234567").
export function chatIdForNumber(number) {
  const s = store.cleanPhone(number).replace(/\D/g, '');
  if (!s.startsWith('00') || s.length < 10) return '';
  return chatIdOf(s.slice(2));
}
export function findContact(number, contacts) {
  const d = store.phoneDigits(number);
  return d.length >= 7 ? contacts.find(c => store.phoneDigits(c.phone) === d) || null : null;
}

// ---------- from the function into the phone's records ----------
function toRecord(it, prev) {
  const to = String(it.chat || '');
  const serverAt = it.statusAt && it.statusAt > it.at ? it.statusAt : it.at;
  const rec = {
    ...(prev || {}),
    id: it.id, chatId: chatIdOf(to), to, number: numberOf(to), dir: it.dir === 'out' ? 'out' : 'in', at: it.at,
    type: it.type || 'other', text: it.text || '',
    media: it.media ? { mime: it.media.mime || '', name: it.media.name || '', size: it.media.size || 0, stored: !!it.media.stored, voice: !!it.media.voice } : null,
    contacts: it.contacts || null, location: it.location || null, reaction: it.reaction || null,
    replyTo: it.replyTo || null, forwarded: !!it.forwarded, wamid: it.wamid || null,
    // Not gone out yet: only the device that holds the full message (prev is queued) sends it; another device just shows the clock.
    status: it.status === 'sending' || it.status === 'retry' ? (prev && prev.status === 'queued' ? 'queued' : 'sending') : (it.status || 'sent'), statusAt: it.statusAt || null, error: it.error || null,
    template: it.template ? { ...((prev && prev.template) || {}), ...it.template } : null,
    paid: !!(it.pricing && it.pricing.billable), drive: it.drive || null, senderName: it.name || '', seq: it.seq || 0,
  };
  // The label: the owner's own choice stays; otherwise the rules decide (received messages only).
  if (!(prev && prev.kindBy === 'owner')) {
    const r = rec.dir === 'in' ? route(rec) : { kind: 'chat', why: '' };
    rec.kind = r.kind; rec.why = r.why; rec.kindBy = 'rule';
  }
  if (rec.wamid || rec.status === 'failed') { delete rec.upload; delete rec.sendMedia; } // the file went out: its copy in the queue is not needed
  // Times come from the function, so two devices that read the same message hold the very same record.
  rec.createdAt = (prev && prev.createdAt) || it.at;
  rec.updatedAt = prev && prev.updatedAt > serverAt ? prev.updatedAt : serverAt;
  return rec;
}
// Saves what the function sent. Returns how many records changed.
async function apply(items) {
  const list = (items || []).filter(it => it && it.id && it.chat && it.at);
  if (!list.length) return 0;
  const erased = await store.erasedIds(store.waMessages);
  const out = [], gone = [];
  for (const it of list) {
    if (it.deleted) { if (await store.rawGet(store.waMessages, it.id)) gone.push(it.id); continue; } // erased at the function: erased here too
    if (erased.has(it.id)) continue; // the owner erased it for good: it does not come back
    const prev = await store.rawGet(store.waMessages, it.id);
    if (prev && (prev.seq || 0) > (it.seq || 0)) continue;
    const rec = toRecord(it, prev);
    if (!prev || JSON.stringify(prev) !== JSON.stringify(rec)) out.push(rec);
  }
  if (out.length) await store.waMessages.saveMany(out);
  if (gone.length) await store.eraseForGood(store.waMessages, gone);
  return out.length + gone.length;
}

let pulling = null;
// Reads everything new. Returns { ok, changed } or { ok:false, text }.
export function pull() { return pulling || (pulling = doPull().finally(() => { pulling = null; })); }
async function doPull() {
  const c = getConfig();
  if (!AVAILABLE || !c.on) return { ok: false, text: '' };
  if (!c.address) return { ok: false, text: MESSAGES.noAddress };
  if (offline()) return { ok: false, text: MESSAGES.offline, offline: true };
  busy = true; tell();
  try {
    let cursor = c.cursor || 0, changed = 0;
    for (let round = 0; round < 500; round++) {
      const r = await call('/api/since', { query: { cursor, limit: 200 } });
      if ((r.version || 0) < FUNCTION_VERSION) { busy = false; setConfig({ error: MESSAGES.old }); return { ok: false, text: MESSAGES.old }; }
      if (round === 0 && (r.top || 0) < cursor && !r.items.length) { cursor = 0; setConfig({ cursor }); continue; } // a new, empty database behind the function
      changed += await apply(r.items);
      cursor = r.cursor || cursor;
      setConfig({ cursor });
      if (!r.more || !r.items.length) break;
    }
    busy = false;
    setConfig({ lastAt: store.now(), error: '' });
    fetchLeftFiles().catch(() => {});
    return { ok: true, changed };
  } catch (e) {
    busy = false;
    const text = errorText(e);
    setConfig({ error: e.code === 'unreachable' || e.code === 'timeout' ? '' : text }); // a passing gap in the internet is not shown as a problem
    return { ok: false, text };
  }
}

// Meta keeps a received file for only 7 days. One the function could not fetch at once (big, or a slow moment)
// is asked for now, so it is safely in the owner's storage even if nobody opens it. Once per file while the app is open.
const asked = new Set();
async function fetchLeftFiles() {
  const from = new Date(Date.now() - 7 * 86400000).toISOString();
  const left = (await store.waMessages.list()).filter(m => m.dir === 'in' && m.media && !m.media.stored && m.at > from && !asked.has(m.id));
  for (const m of left.slice(0, 3)) {
    asked.add(m.id);
    try { await call('/api/media', { query: { id: m.id }, blob: true }); } catch {}
  }
}

// ---------- sending ----------
// WhatsApp shows these as pictures / video / voice; everything else goes as a file.
export function sendTypeFor(mime) {
  const m = String(mime || '').toLowerCase();
  if (m === 'image/jpeg' || m === 'image/png') return 'image';
  if (m === 'video/mp4' || m === 'video/3gpp') return 'video';
  if (['audio/aac', 'audio/mp4', 'audio/mpeg', 'audio/amr', 'audio/ogg'].includes(m)) return 'audio';
  return 'document';
}
const MAX_TEXT = 4096, MAX_CAPTION = 1024, MAX_PICTURE = 5 * 1024 * 1024; // Meta's limits
// Meta takes only JPEG and PNG pictures up to 5 MB; phone photos are often bigger. Others become a smaller JPEG.
async function fitPicture(file) {
  const type = String(file.type || '').toLowerCase();
  if (!type.startsWith('image/') || (['image/jpeg', 'image/png'].includes(type) && file.size <= MAX_PICTURE)) return file;
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 2560 / Math.max(bmp.width, bmp.height));
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(bmp.width * k)); cv.height = Math.max(1, Math.round(bmp.height * k));
    const cx = cv.getContext('2d');
    cx.fillStyle = 'white'; cx.fillRect(0, 0, cv.width, cv.height); cx.drawImage(bmp, 0, 0, cv.width, cv.height);
    const blob = await new Promise(ok => cv.toBlob(ok, 'image/jpeg', 0.88));
    if (blob && blob.size <= MAX_PICTURE) return new File([blob], (file.name || 'Picture').replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' });
  } catch {}
  return file.size > MAX_PICTURE ? null : file;
}
const readUrl = (file) => new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = () => reject(r.error); r.readAsDataURL(file); });

// Is a free reply still possible? { open, until (ISO or null), lastInAt }
export async function windowFor(chatId, at = Date.now()) {
  const last = (await store.waMessages.byIndex('chatId', chatId)).filter(m => m.dir === 'in').reduce((a, m) => (m.at > a ? m.at : a), '');
  if (!last) return { open: false, until: null, lastInAt: null };
  const until = new Date(last).getTime() + WINDOW_MS;
  return { open: at < until - WINDOW_MARGIN_MS, until: new Date(until).toISOString(), lastInAt: last };
}

// opts: { text, file (File or Blob with a name), template: { name, lang, params, text (what it says, for the chat screen) }, replyTo (a message record) }
// Returns { ok: true, message, done (a promise: the try to send it now) } or { ok: false, code, text }.
export async function send(chatId, { text = '', file = null, template = null, replyTo = null } = {}) {
  const c = getConfig();
  if (!AVAILABLE || !c.on) return { ok: false, code: 'off', text: MESSAGES.off };
  const to = toOf(chatId);
  if (!to || (!to.startsWith('u:') && !/^\d{7,15}$/.test(to))) return { ok: false, code: 'number', text: MESSAGES.number };
  if (!template && String(text).length > MAX_TEXT) return { ok: false, code: 'long', text: MESSAGES.long };
  if (file && !(file = await fitPicture(file))) return { ok: false, code: 'bigPicture', text: MESSAGES.bigPicture };
  // WhatsApp has no words under audio, and only 1,024 letters under a file: the words then go as their own message.
  if (file && !template && String(text).trim() && (sendTypeFor(file.type) === 'audio' || String(text).length > MAX_CAPTION)) {
    const first = await send(chatId, { file, replyTo });
    if (!first.ok) return first;
    await new Promise(ok => setTimeout(ok, 5)); // a later time, so the order stays
    const words = await send(chatId, { text });
    return words.ok ? { ...first, done: words.done } : words;
  }
  const type = template ? 'template' : file ? sendTypeFor(file.type) : 'text';
  if (type === 'text' && !String(text).trim()) return { ok: false, code: 'empty', text: MESSAGES.empty };
  if (type !== 'template' && !(await windowFor(chatId)).open) return { ok: false, code: 'window', text: MESSAGES.window };
  const message = await store.waMessages.save({
    id: store.newId('wam'), chatId, to, number: numberOf(to), dir: 'out', at: store.now(), type,
    text: template ? String(template.text || text || '') : String(text || ''),
    media: file ? { mime: file.type || 'application/octet-stream', name: file.name || 'file', size: file.size || 0, stored: false, voice: false } : null,
    upload: file ? { dataUrl: await readUrl(file), name: file.name || 'file', mime: file.type || 'application/octet-stream' } : null,
    template: template ? { name: template.name, lang: template.lang || 'en', params: template.params || [] } : null,
    replyTo: (replyTo && replyTo.wamid) || null, forwarded: false, wamid: null, status: 'queued', statusAt: null, error: null,
    contacts: null, location: null, reaction: null, paid: false, drive: null, senderName: '', seq: 0, kind: 'chat', why: '', kindBy: 'rule',
  });
  return { ok: true, message, done: flush() };
}

let flushing = null, again = false;
// Hands every queued message to the function, oldest first. Stops at the first one that cannot go now.
export function flush() {
  if (flushing) { again = true; return flushing.then(() => flush()); }
  flushing = doFlush().finally(() => { flushing = null; again = false; });
  return flushing;
}
async function doFlush() {
  const c = getConfig();
  if (!AVAILABLE || !c.on || !c.address || offline()) return { ok: false, sent: 0 };
  let sent = 0;
  const queued = (await store.waMessages.byIndex('status', 'queued')).sort((a, b) => (a.at < b.at ? -1 : 1));
  for (let m of queued) {
    try {
      if (m.upload && !m.sendMedia) {
        const body = await (await fetch(m.upload.dataUrl)).blob(); // a data: address: nothing leaves the phone here
        const up = await call('/api/upload', { method: 'POST', raw: body, query: { name: m.upload.name, mime: m.upload.mime } });
        m = await store.waMessages.save({ ...m, sendMedia: up.media, upload: null });
      }
      const r = await call('/api/send', { method: 'POST', json: { id: m.id, at: m.at, to: m.to, type: m.type, text: m.text, template: m.template, media: m.sendMedia || null, replyTo: m.replyTo } });
      await apply([r.item]);
      sent++;
    } catch (e) {
      if (e instanceof WaError && (e.code === 'bad' || e.code === 'refused')) { // it will never go: say so on the message
        await store.waMessages.save({ ...m, status: 'failed', statusAt: store.now(), upload: null, error: { code: 0, title: MESSAGES[e.code], detail: (e.meta && e.meta.title) || '' } });
        continue;
      }
      if (e instanceof WaError && !['unreachable', 'timeout', 'busy', 'meta'].includes(e.code)) setConfig({ error: errorText(e) });
      else if (!(e instanceof WaError)) console.error(e);
      return { ok: false, sent, text: errorText(e) };
    }
  }
  return { ok: true, sent };
}
// "Try again" on a message that failed: a new message with the same words.
export async function resend(id) {
  const m = await store.waMessages.get(id);
  if (!m || m.dir !== 'out' || m.status !== 'failed') return { ok: false, code: 'bad', text: MESSAGES.bad };
  if (m.media) return { ok: false, code: 'bad', text: 'Attach the file again to send it.' };
  return send(m.chatId, { text: m.text, template: m.template ? { ...m.template, text: m.text } : null });
}

// ---------- reading ----------
// Ticks for a sent message: 'clock' (waiting on the phone) | 'one' (sent) | 'two' (delivered) | 'read' | 'failed'. '' for a received one.
export const tickOf = (m) => m.dir !== 'out' ? '' : ({ queued: 'clock', sent: 'one', delivered: 'two', read: 'read', failed: 'failed' })[m.status] || 'clock';
const byTime = (a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : (a.seq || 0) - (b.seq || 0));
export async function messagesFor(chatId) { return (await store.waMessages.byIndex('chatId', chatId)).sort(byTime); }

// The chat list, newest first. A chat whose number is no saved contact has isNew: true (the "New" list).
export async function listChats() {
  const [msgs, marks, contacts] = await Promise.all([store.waMessages.list(), store.waChats.list(), store.contacts.list()]);
  const mark = new Map(marks.map(m => [m.id, m]));
  const groups = new Map();
  for (const m of msgs) { if (!groups.has(m.chatId)) groups.set(m.chatId, []); groups.get(m.chatId).push(m); }
  const nowMs = Date.now();
  const out = [];
  for (const [id, list] of groups) {
    list.sort(byTime);
    const shown = list.filter(m => m.type !== 'reaction');
    const last = shown[shown.length - 1] || list[list.length - 1];
    const ins = shown.filter(m => m.dir === 'in');
    const lastIn = ins[ins.length - 1] || null;
    const readAt = (mark.get(id) && mark.get(id).readAt) || '';
    const number = list[0].number || '';
    const contact = number ? findContact(number, contacts) : null;
    const senderName = (lastIn && lastIn.senderName) || (ins.find(m => m.senderName) || {}).senderName || '';
    const until = lastIn ? new Date(lastIn.at).getTime() + WINDOW_MS : 0;
    out.push({
      id, to: list[0].to, number, contactId: contact ? contact.id : null, isNew: !contact,
      name: contact ? store.displayName(contact) : senderName || number || 'Unknown', senderName,
      last, lastAt: last.at, lastInAt: lastIn ? lastIn.at : null, unread: ins.filter(m => m.at > readAt).length,
      windowOpen: !!lastIn && nowMs < until - WINDOW_MARGIN_MS, windowUntil: lastIn ? new Date(until).toISOString() : null,
      toFile: ins.filter(m => m.kind !== 'chat' && !m.filed).length, // profiles and contact cards not yet added
    });
  }
  return out.sort((a, b) => (a.lastAt < b.lastAt ? 1 : -1));
}
export async function unreadTotal() { return (await listChats()).reduce((n, c) => n + c.unread, 0); }

// Opening a chat: everything in it counts as read (and, when switched on, the sender sees blue ticks).
export async function markRead(chatId) {
  const ins = (await store.waMessages.byIndex('chatId', chatId)).filter(m => m.dir === 'in').sort(byTime);
  const lastIn = ins[ins.length - 1];
  if (!lastIn) return false;
  const cur = (await store.waChats.get(chatId)) || { id: chatId, number: lastIn.number };
  if ((cur.readAt || '') >= lastIn.at) return false;
  await store.waChats.save({ ...cur, readAt: lastIn.at });
  const c = getConfig();
  if (c.on && c.readTicks && !offline()) call('/api/read', { method: 'POST', json: { id: lastIn.id } }).catch(() => {});
  return true;
}
// One tap on the label: the owner's choice ('chat' | 'profile' | 'contact'); the rules do not change it back.
export async function setKind(id, kind) {
  const m = await store.waMessages.get(id);
  return m ? store.waMessages.save({ ...m, kind, kindBy: 'owner', why: '' }) : null;
}
// After "Add as idea" / "Add shadchan": remember what the message became ({ personId } or { contactId }).
export async function setFiled(id, filed) {
  const m = await store.waMessages.get(id);
  return m ? store.waMessages.save({ ...m, filed: filed || null }) : null;
}

// A received or sent file, as an address the page can show. Kept only while the app is open
// (the file itself stays with the function; "Add as idea" copies it into the person's files).
const urls = new Map();
export async function mediaBlob(msg) {
  if (msg.upload && msg.upload.dataUrl) return (await fetch(msg.upload.dataUrl)).blob();
  return call('/api/media', { query: { id: msg.id }, blob: true });
}
export async function mediaUrl(msg) {
  if (!urls.has(msg.id)) urls.set(msg.id, URL.createObjectURL(await mediaBlob(msg)));
  return urls.get(msg.id);
}

// ---------- when: on opening the app, every minute while it shows, on coming back online ----------
let started = false;
export function round() {
  if (!AVAILABLE || !getConfig().on) return Promise.resolve({ ok: false });
  return flush().then(() => pull());
}
export function start() {
  if (started || !AVAILABLE) return;
  started = true;
  const showing = () => typeof document === 'undefined' || document.visibilityState === 'visible';
  window.addEventListener('online', () => { round(); });
  document.addEventListener('visibilitychange', () => { if (showing()) round(); });
  setInterval(() => { if (showing()) round(); }, PULL_MS);
  round();
}
