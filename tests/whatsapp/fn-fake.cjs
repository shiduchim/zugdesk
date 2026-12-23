// The real function code (app/whatsapp/index.js) with a pretend database and pretend file storage kept in memory.
// Used by the tests only. `zugdeskWhatsapp` is exported too, so Google's own functions-framework can run this file.
'use strict';
const path = require('path');
const { Readable } = require('stream');
const { makeHandler } = require(path.join(__dirname, '../../app/whatsapp/index.js'));

function fakeDeps(env) {
  const docs = new Map(), waiting = new Map(), blobs = new Map();
  let seq = 0;
  const copy = (x) => (x == null ? null : JSON.parse(JSON.stringify(x)));
  const db = {
    async get(id) { return copy(docs.get(id)); },
    async update(id, fn) {
      const next = fn(copy(docs.get(id)));
      if (!next) return null;
      const out = { ...next, id, seq: ++seq };
      docs.set(id, copy(out));
      return out;
    },
    async top() { return seq; },
    async byWamid(wamid) { return copy([...docs.values()].find((d) => d.wamid === wamid)); },
    async since(cursor, limit) { return [...docs.values()].filter((d) => d.seq > cursor).sort((a, b) => a.seq - b.seq).slice(0, limit).map(copy); },
    async driveWaiting(limit) { return [...docs.values()].filter((d) => d.drive === 'wait').slice(0, limit).map(copy); },
    async stash(wamid, s) { waiting.set(wamid, [...(waiting.get(wamid) || []), copy(s)]); },
    async unstash(wamid) { const l = waiting.get(wamid) || []; waiting.delete(wamid); return l; },
  };
  const files = {
    async put(key, body, mime) {
      const buf = Buffer.isBuffer(body) ? body : Buffer.from(await new Response(body).arrayBuffer());
      blobs.set(key, { buf, mime });
      return buf.length;
    },
    async remove(key) { blobs.delete(key); },
    async open(key) { const f = blobs.get(key); return f ? { stream: Readable.from([f.buf]), size: f.buf.length, mime: f.mime } : null; },
  };
  return { db, files, env };
}
exports.make = (env) => makeHandler(fakeDeps(env));
let live = null;
exports.zugdeskWhatsapp = (req, res) => { live = live || makeHandler(fakeDeps(process.env)); return live(req, res); };
