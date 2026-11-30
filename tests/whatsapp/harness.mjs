// Test helpers: a pretend Meta, the function on a local address, and a small file server for the app.
// No npm: Node's own http only. Set ZD_FF to a folder that holds node_modules/@google-cloud/functions-framework
// to run the function under Google's real framework instead of the small stand-in below.
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
export const SECRET = 'test-app-secret', TOKEN = 'test-meta-token', VERIFY = 'test-verify-word', PHONE_ID = '100200300';
export const KEY = 'k'.repeat(64);
export const REFUSED = '972509999999'; // the pretend Meta refuses messages to this number

const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
const readBody = (req) => new Promise((resolve) => { const parts = []; req.on('data', (c) => parts.push(c)); req.on('end', () => resolve(Buffer.concat(parts))); });

// ---------- pretend Meta ----------
export async function startMeta() {
  const got = { messages: [], reads: [], uploads: 0, mediaAsked: [] };
  const media = new Map(); // id -> { buf, mime }
  let n = 0, down = false;
  const server = http.createServer(async (req, res) => {
    const body = await readBody(req);
    const url = new URL(req.url, 'http://x');
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
    if (req.headers.authorization !== 'Bearer ' + TOKEN) return json(401, { error: { code: 190, message: 'Invalid OAuth access token' } });
    if (down) return json(503, { error: { code: 2, message: 'Service temporarily unavailable' } });
    const p = url.pathname.replace(/^\/v\d+\.\d+/, '');
    if (req.method === 'POST' && p === `/${PHONE_ID}/messages`) {
      const b = JSON.parse(body.toString('utf8'));
      if (b.status === 'read') { got.reads.push(b.message_id); return json(200, { success: true }); }
      if (b.to === REFUSED) return json(400, { error: { code: 131030, message: '(#131030) Recipient phone number not in allowed list', error_data: { details: 'Add the number to the allowed list first.' } } });
      const id = 'wamid.OUT' + (++n);
      got.messages.push({ id, ...b });
      return json(200, { messaging_product: 'whatsapp', contacts: [{ input: b.to, wa_id: b.to }], messages: [{ id }] });
    }
    if (req.method === 'POST' && p === `/${PHONE_ID}/media`) { got.uploads++; got.lastUploadBytes = body.length; return json(200, { id: 'up' + got.uploads }); }
    if (req.method === 'GET' && p === `/${PHONE_ID}`) return json(200, { display_phone_number: String.fromCharCode(43) + '972 50-555-0100', verified_name: 'Test Number', quality_rating: 'GREEN', id: PHONE_ID });
    if (req.method === 'GET' && p.startsWith('/dl/')) {
      const f = media.get(p.slice(4));
      if (!f) return json(404, { error: { code: 100, message: 'gone' } });
      res.writeHead(200, { 'Content-Type': f.mime, 'Content-Length': f.buf.length }); return res.end(f.buf);
    }
    if (req.method === 'GET' && media.has(p.slice(1))) {
      const f = media.get(p.slice(1)); got.mediaAsked.push(p.slice(1));
      return json(200, { url: `http://127.0.0.1:${server.address().port}/dl/${p.slice(1)}`, mime_type: f.mime, file_size: f.buf.length, id: p.slice(1) });
    }
    return json(404, { error: { code: 100, message: 'Unsupported request ' + req.method + ' ' + p } });
  });
  const port = await listen(server);
  let hook = '', inN = 0;
  // Sends one webhook to the function, signed the way Meta signs it.
  async function post(value, { secret = SECRET } = {}) {
    const raw = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: 'WABA1', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { display_phone_number: '972505550100', phone_number_id: PHONE_ID }, ...value } }] }] });
    const sig = 'sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex');
    const r = await fetch(hook + '/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': sig }, body: raw });
    return r.status;
  }
  const secs = (at) => String(Math.floor((at ? new Date(at).getTime() : Date.now()) / 1000));
  return {
    base: `http://127.0.0.1:${port}`, got, post,
    setHook(u) { hook = u; }, setDown(v) { down = v; },
    addMedia(id, buf, mime) { media.set(id, { buf, mime }); },
    // A message from a person. `part` is Meta's own shape, e.g. { type:'text', text:{ body } }.
    incoming(from, name, part, at) {
      const id = 'wamid.IN' + (++inN);
      return post({ contacts: [{ profile: { name }, wa_id: from }], messages: [{ from, id, timestamp: secs(at), ...part }] }).then((status) => ({ status, id }));
    },
    status(wamid, status, to, extra = {}) { return post({ statuses: [{ id: wamid, status, timestamp: secs(), recipient_id: to, ...extra }] }); },
    close: () => new Promise((r) => server.close(r)),
  };
}

// ---------- the function ----------
export async function startFunction(metaBase, extraEnv = {}) {
  const env = { WA_TOKEN: TOKEN, WA_APP_SECRET: SECRET, WA_VERIFY_TOKEN: VERIFY, WA_PHONE_ID: PHONE_ID, APP_KEY: KEY, BUCKET: 'test-bucket', GRAPH_BASE: metaBase, ...extraEnv };
  if (process.env.ZD_FF) { // Google's real framework, as on Cloud Run
    const probe = http.createServer(); const port = await listen(probe); await new Promise((r) => probe.close(r));
    const bin = path.join(process.env.ZD_FF, 'node_modules/@google-cloud/functions-framework/build/src/main.js');
    const child = spawn(process.execPath, [bin, '--target=zugdeskWhatsapp', '--source=' + path.join(here, 'fn-fake.cjs'), '--port=' + port], { env: { ...process.env, ...env, NODE_PATH: path.join(process.env.ZD_FF, 'node_modules') }, stdio: ['ignore', 'inherit', 'inherit'] });
    const base = `http://127.0.0.1:${port}`;
    for (let i = 0; i < 100; i++) { try { await fetch(base + '/'); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
    return { base, real: true, close: async () => { child.kill(); } };
  }
  const handler = require('./fn-fake.cjs').make(env);
  const server = http.createServer(async (req, res) => {
    const rawBody = await readBody(req);
    const url = new URL(req.url, 'http://x');
    const type = String(req.headers['content-type'] || '');
    req.path = url.pathname; req.query = Object.fromEntries(url.searchParams); req.rawBody = rawBody;
    req.body = type.includes('application/json') ? (() => { try { return JSON.parse(rawBody.toString('utf8')); } catch { return {}; } })() : type.includes('octet-stream') ? rawBody : {};
    res.status = (c) => { res.statusCode = c; return res; };
    res.set = (k, v) => { res.setHeader(k, v); return res; };
    res.send = (x) => { res.end(typeof x === 'string' || Buffer.isBuffer(x) ? x : JSON.stringify(x)); return res; };
    res.json = (o) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(o)); return res; };
    await handler(req, res);
  });
  const port = await listen(server);
  return { base: `http://127.0.0.1:${port}`, real: false, close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) };
}

// ---------- the app's files ----------
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.gs': 'text/plain' };
export async function startApp() {
  const root = path.join(here, '../../app');
  const server = http.createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p === '/__blank') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<!doctype html><title>blank</title>'); }
    const file = path.join(root, p === '/' ? 'index.html' : p);
    if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    fs.createReadStream(file).pipe(res);
  });
  const port = await listen(server);
  return { base: `http://127.0.0.1:${port}`, close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) };
}
