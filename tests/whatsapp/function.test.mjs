// The function (app/whatsapp/index.js) against a pretend Meta. Run: node --test "tests/whatsapp/*.test.mjs"
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import { startMeta, startFunction, KEY, VERIFY, REFUSED } from './harness.mjs';

let meta, fn;
const api = async (path, { method = 'GET', json, raw, key = KEY } = {}) => {
  const r = await fetch(fn.base + path, { method, headers: { 'X-ZugDesk-Key': key, ...(json ? { 'Content-Type': 'application/json' } : raw ? { 'Content-Type': 'application/octet-stream' } : {}) }, body: json ? JSON.stringify(json) : raw });
  return { status: r.status, body: await r.json() };
};
const all = async () => (await api('/api/since?cursor=0')).body.items;
const A = '972501110001', B = '972502220002';

before(async () => { meta = await startMeta(); fn = await startFunction(meta.base); meta.setHook(fn.base); });
after(async () => { await fn.close(); await meta.close(); });

test('Meta checks the address: right word gets the challenge back, wrong word is refused', async () => {
  const ok = await fetch(`${fn.base}/webhook?hub.mode=subscribe&hub.verify_token=${VERIFY}&hub.challenge=12345`);
  assert.equal(ok.status, 200); assert.equal(await ok.text(), '12345');
  assert.equal((await fetch(`${fn.base}/webhook?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1`)).status, 403);
});

test('a webhook with a wrong signature is refused and nothing is stored', async () => {
  assert.equal(await meta.post({ messages: [{ from: A, id: 'wamid.FAKE', timestamp: '1', type: 'text', text: { body: 'x' } }] }, { secret: 'not-the-secret' }), 401);
  assert.equal((await all()).length, 0);
});

test('app calls need the key', async () => {
  assert.deepEqual([(await api('/api/ping', { key: 'wrong' })).status, (await api('/api/since', { key: '' })).status], [401, 401]);
  const ping = await api('/api/ping?check=1');
  assert.equal(ping.status, 200);
  assert.deepEqual(ping.body.ready, { token: true, secret: true, verify: true, phone: true, bucket: true });
  assert.equal(ping.body.number.number, '00972505550100');
  const pre = await fetch(fn.base + '/api/since', { method: 'OPTIONS', headers: { Origin: 'https://example.org', 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'x-zugdesk-key' } });
  assert.equal(pre.status, 204); assert.match(pre.headers.get('access-control-allow-headers'), /x-zugdesk-key/);
});

test('received: text, the same one twice, contact card, file', async () => {
  const one = await meta.incoming(A, 'Chana Gold', { type: 'text', text: { body: 'Hello from A' } });
  assert.equal(one.status, 200);
  await meta.post({ contacts: [{ profile: { name: 'Chana Gold' }, wa_id: A }], messages: [{ from: A, id: one.id, timestamp: '1700000000', type: 'text', text: { body: 'Hello from A' } }] }); // Meta repeats
  await meta.incoming(B, 'New Person', { type: 'contacts', contacts: [{ name: { formatted_name: 'Mrs. Leah Weiss', first_name: 'Leah' }, phones: [{ phone: String.fromCharCode(43) + '972 50-333-0003', wa_id: '972503330003', type: 'CELL' }] }] });
  meta.addMedia('MEDIA1', Buffer.from('%PDF-1.4 pretend profile'), 'application/pdf');
  await meta.incoming(B, 'New Person', { type: 'document', document: { id: 'MEDIA1', mime_type: 'application/pdf', filename: 'Dovid Klein.pdf', caption: 'His resume', sha256: 'x' }, context: { forwarded: true } });
  const items = await all();
  assert.equal(items.filter(i => i.text === 'Hello from A').length, 1);
  const hello = items.find(i => i.text === 'Hello from A');
  assert.deepEqual([hello.chat, hello.dir, hello.name, hello.status], [A, 'in', 'Chana Gold', 'received']);
  assert.deepEqual(items.find(i => i.type === 'contacts').contacts, [{ name: 'Mrs. Leah Weiss', org: '', phones: [{ number: '972503330003', type: 'CELL' }] }]);
  const doc = items.find(i => i.type === 'document');
  assert.deepEqual([doc.text, doc.forwarded, doc.media.name, doc.media.stored, doc.media.size, doc.drive], ['His resume', true, 'Dovid Klein.pdf', true, 24, 'wait']);
  const seqs = items.map(i => i.seq);
  assert.deepEqual(seqs, [...seqs].sort((a, b) => a - b));
  // the file itself, with the key only
  const file = await fetch(`${fn.base}/api/media?id=${doc.id}`, { headers: { 'X-ZugDesk-Key': KEY } });
  assert.equal(file.headers.get('content-type'), 'application/pdf');
  assert.equal(await file.text(), '%PDF-1.4 pretend profile');
  assert.equal((await fetch(`${fn.base}/api/media?id=${doc.id}`)).status, 401);
});

test('"what came after N" hands out each change once, in order', async () => {
  const first = (await api('/api/since?cursor=0&limit=2')).body;
  assert.equal(first.items.length, 2); assert.equal(first.more, true);
  const rest = (await api(`/api/since?cursor=${first.cursor}`)).body;
  assert.equal(rest.more, false);
  assert.equal(new Set([...first.items, ...rest.items].map(i => i.id)).size, first.items.length + rest.items.length);
  const none = (await api(`/api/since?cursor=${rest.cursor}`)).body;
  assert.deepEqual([none.items.length, none.cursor, none.top], [0, rest.cursor, rest.cursor]);
});

test('send a text; asking twice sends once; ticks arrive and never go backwards', async () => {
  const before = meta.got.messages.length;
  const body = { id: 'wam_test-text-0001', at: new Date().toISOString(), to: A, type: 'text', text: 'Thank you, I will look' };
  const r1 = await api('/api/send', { method: 'POST', json: body });
  assert.equal(r1.status, 200); assert.equal(r1.body.item.status, 'sent');
  const r2 = await api('/api/send', { method: 'POST', json: body });
  assert.equal(r2.body.item.wamid, r1.body.item.wamid);
  assert.equal(meta.got.messages.length, before + 1);
  assert.deepEqual([meta.got.messages.at(-1).to, meta.got.messages.at(-1).text.body, r1.body.item.at], [A, 'Thank you, I will look', body.at]);
  const wamid = r1.body.item.wamid;
  await meta.status(wamid, 'read', A);
  await meta.status(wamid, 'delivered', A); // late and out of order
  await meta.status(wamid, 'sent', A, { pricing: { billable: false, category: 'service' } });
  const item = (await all()).find(i => i.id === body.id);
  assert.equal(item.status, 'read');
});

test('a tick that arrives before the send finished is not lost', async () => {
  // the next message Meta accepts will be wamid.OUT<n>: its "delivered" comes first
  const next = 'wamid.OUT' + (meta.got.messages.length + 1);
  assert.equal(await meta.status(next, 'delivered', A), 200);
  const r = await api('/api/send', { method: 'POST', json: { id: 'wam_test-early-0001', to: A, type: 'text', text: 'Early tick' } });
  assert.deepEqual([r.body.item.wamid, r.body.item.status], [next, 'delivered']);
});

test('Meta refuses: the message is marked failed with the reason; Meta down: nothing sent, a later try works', async () => {
  const no = await api('/api/send', { method: 'POST', json: { id: 'wam_test-refused-01', to: REFUSED, type: 'text', text: 'Hello' } });
  assert.deepEqual([no.status, no.body.item.status, no.body.item.error.code], [200, 'failed', 131030]);
  meta.setDown(true);
  const body = { id: 'wam_test-down-0001', to: A, type: 'text', text: 'While Meta is down' };
  const down = await api('/api/send', { method: 'POST', json: body });
  assert.deepEqual([down.status, down.body.error], [502, 'meta']);
  meta.setDown(false);
  const up = await api('/api/send', { method: 'POST', json: body });
  assert.equal(up.body.item.status, 'sent');
  assert.equal(meta.got.messages.filter(m => m.text && m.text.body === 'While Meta is down').length, 1);
  const failed = await api('/api/send', { method: 'POST', json: { id: 'wam_test-status-fail', to: A, type: 'text', text: 'Will fail later' } });
  await meta.status(failed.body.item.wamid, 'failed', A, { errors: [{ code: 131026, title: 'Message undeliverable' }] });
  assert.deepEqual((await all()).find(i => i.id === 'wam_test-status-fail').error.title, 'Message undeliverable');
});

test('template, a file to send, a reply, read ticks', async () => {
  const t = await api('/api/send', { method: 'POST', json: { id: 'wam_test-template-1', to: B, type: 'template', text: 'Hello Leah, …', template: { name: 'hello_again', lang: 'en', params: ['Leah'] } } });
  assert.equal(t.body.item.status, 'sent');
  assert.deepEqual(meta.got.messages.at(-1).template, { name: 'hello_again', language: { code: 'en' }, components: [{ type: 'body', parameters: [{ type: 'text', text: 'Leah' }] }] });
  const up = await api('/api/upload?name=My%20profile.pdf&mime=application/pdf', { method: 'POST', raw: Buffer.from('%PDF my own profile') });
  assert.equal(up.status, 200); assert.equal(up.body.media.size, 19);
  const hello = (await all()).find(i => i.text === 'Hello from A');
  const d = await api('/api/send', { method: 'POST', json: { id: 'wam_test-document-1', to: A, type: 'document', text: 'My profile', media: up.body.media, replyTo: hello.wamid } });
  assert.equal(d.body.item.status, 'sent');
  const sent = meta.got.messages.at(-1);
  assert.deepEqual([sent.type, sent.document, sent.context], ['document', { id: 'up1', caption: 'My profile', filename: 'My profile.pdf' }, { message_id: hello.wamid }]);
  const back = await fetch(`${fn.base}/api/media?id=wam_test-document-1`, { headers: { 'X-ZugDesk-Key': KEY } });
  assert.equal(await back.text(), '%PDF my own profile');
  assert.equal((await api('/api/read', { method: 'POST', json: { id: hello.id } })).body.done, true);
  assert.equal(meta.got.reads.at(-1), hello.wamid);
});

test('Meta busy while a file is handed over: "try again", not "refused"', async () => {
  meta.setDown(true);
  const r = await api('/api/upload?name=a.pdf&mime=application/pdf', { method: 'POST', raw: Buffer.from('%PDF') });
  meta.setDown(false);
  assert.deepEqual([r.status, r.body.error], [502, 'meta']);
});

test('the connection breaks after Meta was asked: marked "may have been sent", never sent again by itself', async () => {
  const { makeHandler } = createRequire(import.meta.url)('../../app/whatsapp/index.js');
  const run = async (code) => {
    let row = null, asked = 0, out = null;
    const db = { get: async () => row, update: async (id, fn) => { const n = fn(row); if (n) row = n; return n; }, unstash: async () => [] };
    const handler = makeHandler({ db, files: {}, env: { APP_KEY: KEY, WA_TOKEN: 't', WA_PHONE_ID: '1' }, fetch: async () => { asked++; throw Object.assign(new TypeError('fetch failed'), { cause: { code } }); } });
    const res = { set() { return res; }, status(c) { res.code = c; return res; }, json(o) { out = o; return res; } };
    for (let i = 0; i < 2; i++) await handler({ method: 'POST', path: '/api/send', headers: { 'x-zugdesk-key': KEY }, body: { id: 'wam_break123', to: A, type: 'text', text: 'Hi' } }, res);
    return [asked, row.status, res.code];
  };
  assert.deepEqual(await run('ECONNRESET'), [1, 'failed', 200]);
  assert.deepEqual(await run('ENOTFOUND'), [2, 'retry', 502]); // never left: the second try asks again
});

test('delete: words and file go, a marker stays, Meta sending it again does not bring it back', async () => {
  meta.addMedia('DEL1', Buffer.from('%PDF private'), 'application/pdf');
  const value = { contacts: [{ profile: { name: 'Private Name' }, wa_id: B }], messages: [{ from: B, id: 'wamid.DEL', timestamp: '1700000000', type: 'document', document: { id: 'DEL1', mime_type: 'application/pdf', filename: 'secret.pdf', caption: 'private words' } }] };
  await meta.post(value);
  const m = (await all()).find((x) => x.wamid === 'wamid.DEL');
  assert.equal(m.media.stored, true);
  assert.deepEqual((await api('/api/delete', { method: 'POST', json: { ids: [m.id, 'wam_nothere'] } })).body.done, 1);
  await meta.post(value);
  const after = (await all()).find((x) => x.id === m.id);
  assert.equal(after.deleted, true);
  assert.doesNotMatch(JSON.stringify(after), /private|secret/i);
  assert.equal((await api('/api/media?id=' + m.id)).status, 404);
  assert.deepEqual([(await api('/api/delete', { method: 'POST', json: { ids: [m.id] } })).body.done, (await api('/api/delete', { method: 'POST', json: { ids: [] } })).status, (await api('/api/delete', { method: 'POST', json: { ids: [m.id] }, key: 'wrong' })).status], [0, 400, 401]);
});

test('the chat tool: lists, shows, answers and deletes; sending and deleting need --yes; closed after 24 hours', async () => {
  const run = (...args) => new Promise((ok) => execFile(process.execPath, [new URL('../../tools/wa.mjs', import.meta.url).pathname, ...args], { env: { ...process.env, WA_ADDRESS: fn.base, WA_KEY: KEY, NODE_USE_ENV_PROXY: '' } }, (e, out, err) => ok({ code: e ? e.code : 0, out, err })));
  const C = '972506660006', D = '972507770007';
  await meta.incoming(C, 'Tool Tester', { type: 'text', text: { body: 'Is this still relevant?' } });
  await meta.incoming(D, 'Long Ago', { type: 'text', text: { body: 'Old words' } }, '2026-01-05T10:00:00Z');
  assert.match((await run('list')).out, /Tool Tester.*00972506660006.*waiting for an answer/);
  assert.match((await run('show', '00' + C)).out, /Is this still relevant\?/);
  const n = meta.got.messages.length;
  assert.match((await run('send', C, 'Yes, thank you')).out, /NOT SENT/);
  assert.equal(meta.got.messages.length, n);
  assert.match((await run('send', C, 'Yes, thank you', '--yes')).out, /Sent/);
  assert.deepEqual([meta.got.messages.length, meta.got.messages.at(-1).text.body], [n + 1, 'Yes, thank you']);
  assert.equal((await run('send', D, 'Too late', '--yes')).code, 1);
  assert.match((await run('delete', '--chat', D, '--before', '2026-02-01')).out, /1 message.*NOT DELETED/s);
  assert.match((await run('delete', '--chat', D, '--before', '2026-02-01', '--yes')).out, /Deleted 1/);
  assert.doesNotMatch((await run('list')).out, /Long Ago/);
  assert.equal((await run('delete', '--yes')).code, 1); // never "everything" by accident
});

test('bad requests are refused without reaching Meta', async () => {
  const n = meta.got.messages.length;
  for (const json of [{ id: 'x', to: A, type: 'text', text: 'a' }, { id: 'wam_test-bad-00001', to: '12', type: 'text', text: 'a' }, { id: 'wam_test-bad-00002', to: A, type: 'text', text: '  ' }, { id: 'wam_test-bad-00003', to: A, type: 'image' }, { id: 'wam_test-bad-00004', to: A, type: 'nonsense' }]) {
    const r = await api('/api/send', { method: 'POST', json });
    assert.deepEqual([r.status, r.body.error], [400, 'bad'], JSON.stringify(json));
  }
  assert.equal(meta.got.messages.length, n);
  assert.equal((await api('/api/nothing')).status, 404);
});

test('Drive list: files wait there until marked done', async () => {
  const w = (await api('/api/drive')).body.items;
  assert.deepEqual(w.map(x => [x.file, x.from, x.name, x.text]), [['Dovid Klein.pdf', '00' + B, 'New Person', 'His resume']]);
  await api('/api/drive', { method: 'POST', json: { done: [w[0].id] } });
  assert.equal((await api('/api/drive')).body.items.length, 0);
  assert.equal((await all()).find(i => i.id === w[0].id).drive, 'done');
});

test('a function with no key set refuses every app call', async () => {
  const bare = await startFunction(meta.base, { APP_KEY: '' });
  try {
    const r = await fetch(bare.base + '/api/ping', { headers: { 'X-ZugDesk-Key': '' } });
    assert.deepEqual([r.status, (await r.json()).error], [503, 'setup']);
  } finally { await bare.close(); }
});
