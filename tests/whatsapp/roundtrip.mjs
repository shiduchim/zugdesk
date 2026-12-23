// WhatsApp round trip in a real browser (F4): pretend Meta -> the function -> the app's records -> a reply -> ticks.
// Run: node tests/whatsapp/roundtrip.mjs   (Playwright's Chromium; no real WhatsApp, no real Google)
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startMeta, startFunction, startApp, KEY, REFUSED } from './harness.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');

const KNOWN = '972501110001', UNKNOWN = '972502220002', OLD = '972503330003';
const PROFILE_HE = 'שם: שרה לוי\nגיל: 22\nגובה: 1.63\nסמינר: בית יעקב ירושלים\nעיר: בני ברק\nמחפשת: בן תורה רציני';
const steps = [];
const step = (name) => { steps.push(name); console.log('ok  ' + name); };

const meta = await startMeta(), fn = await startFunction(meta.base), app = await startApp();
meta.setHook(fn.base);
const browser = await chromium.launch();
let failed = null;
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 800 }, serviceWorkers: 'block' });
  const page = await context.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  const outside = []; // requests that leave the app's own address
  page.on('request', (r) => { if (!r.url().startsWith(app.base) && !r.url().startsWith('data:') && !r.url().startsWith('blob:')) outside.push(r.url()); });

  // 1. A phone that still has the database from before WhatsApp: its records must survive the upgrade.
  await page.goto(app.base + '/__blank');
  await page.evaluate(() => new Promise((resolve, reject) => {
    const req = indexedDB.open('zugdesk', 3);
    req.onupgradeneeded = () => { for (const n of ['contacts', 'people', 'notes', 'events', 'followUps', 'folders', 'sources', 'interests', 'offers', 'tries', 'stageEvents', 'dateEvents', 'profile', 'profileVersions', 'shares', 'attachments', 'activity', 'meta']) req.result.createObjectStore(n, { keyPath: 'id' }); };
    req.onsuccess = () => { const db = req.result; const t = db.transaction('contacts', 'readwrite'); t.objectStore('contacts').put({ id: 'c_old', firstName: 'Chana', lastName: 'Gold', phone: '00972501110001', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' }); t.oncomplete = () => { db.close(); resolve(); }; t.onerror = () => reject(t.error); };
    req.onerror = () => reject(req.error);
  }));
  await page.goto(app.base + '/index.html');
  await page.waitForSelector('#content *');
  const run = (fn2, arg) => page.evaluate(fn2, arg);
  // the same module copies the app itself uses
  await run(async () => { window.T = { wa: await import('/js/wa.js'), store: await import('/js/store.js') }; });
  assert.deepEqual(await run(async () => [T.store.SCHEMA_VERSION, (await T.store.contacts.get('c_old')).firstName, (await T.store.waMessages.list()).length]), [4, 'Chana', 0]);
  step('database upgrade keeps the old records and adds the WhatsApp stores');

  // 2. Off by default: nothing leaves the app's address.
  assert.equal(await run(() => T.wa.getConfig().on), false);
  assert.deepEqual(await run(async () => [(await T.wa.pull()).ok, (await T.wa.send('wac_972501110001', { text: 'x' })).code]), [false, 'off']);
  assert.deepEqual(outside, []);
  step('switched off: no pull, no send, no request outside the app');

  // 3. Wrong key, then the right one.
  await run((a) => T.wa.setConfig({ on: true, address: a.base, key: 'wrong-key' }), { base: fn.base });
  assert.match((await run(() => T.wa.pull())).text, /key does not match/);
  await run((a) => T.wa.setConfig({ key: a.KEY, error: '' }), { KEY });
  assert.equal((await run(() => T.wa.testConnection())).text, 'Connected. Number 00972505550100 (Test Number).');
  step('wrong key is explained; test connection names the number without a plus sign');

  // 4. Receive and route.
  await meta.incoming(KNOWN, 'Chana G', { type: 'text', text: { body: 'Hello, I have an idea for you' } });
  await meta.incoming(KNOWN, 'Chana G', { type: 'text', text: { body: PROFILE_HE } });
  await meta.incoming(UNKNOWN, 'Leah W', { type: 'contacts', contacts: [{ name: { formatted_name: 'Mrs. Rivka Stern' }, phones: [{ wa_id: '972504440004', type: 'CELL' }] }] });
  meta.addMedia('MEDIA9', Buffer.from('%PDF-1.4 pretend profile file'), 'application/pdf');
  await meta.incoming(UNKNOWN, 'Leah W', { type: 'document', document: { id: 'MEDIA9', mime_type: 'application/pdf', filename: 'Dovid Klein.pdf' } });
  await meta.incoming(OLD, 'Old Chat', { type: 'text', text: { body: 'Message from two days ago' } }, Date.now() - 50 * 3600000);
  const pulled = await run(() => T.wa.pull());
  assert.deepEqual([pulled.ok, pulled.changed], [true, 5]);
  const chats = await run(() => T.wa.listChats());
  const byNumber = Object.fromEntries(chats.map((c) => [c.number, c]));
  assert.deepEqual(Object.keys(byNumber).sort(), ['00' + KNOWN, '00' + UNKNOWN, '00' + OLD].sort());
  const known = byNumber['00' + KNOWN], unknown = byNumber['00' + UNKNOWN], old = byNumber['00' + OLD];
  assert.deepEqual([known.contactId, known.isNew, known.name, known.unread, known.windowOpen, known.toFile], ['c_old', false, 'Chana Gold', 2, true, 1]);
  assert.deepEqual([unknown.contactId, unknown.isNew, unknown.name, unknown.unread, unknown.toFile], [null, true, 'Leah W', 2, 2]);
  assert.deepEqual([old.windowOpen, old.isNew], [false, true]);
  const kinds = async (id) => (await run((cid) => T.wa.messagesFor(cid), id)).map((m) => [m.kind, m.why]);
  assert.deepEqual(await kinds(known.id), [['chat', ''], ['profile', 'Reads like a profile: name, age, height, yeshiva or seminary, looking for, city']]);
  assert.deepEqual(await kinds(unknown.id), [['contact', 'Contact card'], ['profile', 'File']]);
  assert.equal((await run(() => T.wa.pull())).changed, 0);
  step('received: known sender in their chat, unknown in New; contact card, profile text (Hebrew), file and chat labelled');

  // 5. The file comes through the function; the owner changes a label; reading clears the count.
  assert.equal(await run(async (cid) => { const m = (await T.wa.messagesFor(cid))[1]; return (await T.wa.mediaBlob(m)).text(); }, unknown.id), '%PDF-1.4 pretend profile file');
  await run(async (cid) => { const m = (await T.wa.messagesFor(cid))[1]; await T.wa.setKind(m.id, 'chat'); }, known.id);
  await run((cid) => T.wa.markRead(cid), known.id);
  await run(() => T.wa.setConfig({ cursor: 0 })); // read everything again: the owner's label must stay
  await run(() => T.wa.pull());
  assert.deepEqual((await kinds(known.id))[1], ['chat', '']);
  assert.equal((await run(() => T.wa.listChats())).find((c) => c.id === known.id).unread, 0);
  assert.equal(await run(() => T.wa.unreadTotal()), 3);
  step('file opens; a label the owner changed stays after reading again; unread count follows');

  // 6. Reply, then ticks: sent -> delivered -> read.
  const tick = (id) => run(async (mid) => T.wa.tickOf(await T.store.waMessages.get(mid)), id);
  const reply = await run(async (cid) => { const r = await T.wa.send(cid, { text: 'Thank you, please send more details' }); await r.done; return r.message.id; }, known.id);
  assert.equal(await tick(reply), 'one');
  const out = meta.got.messages.at(-1);
  assert.deepEqual([out.to, out.type, out.text.body], [KNOWN, 'text', 'Thank you, please send more details']);
  await meta.status(out.id, 'delivered', KNOWN);
  await run(() => T.wa.pull());
  assert.equal(await tick(reply), 'two');
  await meta.status(out.id, 'read', KNOWN);
  await run(() => T.wa.pull());
  assert.equal(await tick(reply), 'read');
  assert.equal(meta.got.messages.filter((m) => m.text && m.text.body === 'Thank you, please send more details').length, 1);
  step('reply goes out once; ticks move sent -> delivered -> read');

  // 7. After 24 hours a normal reply is stopped on the phone; a template goes.
  const late = await run((cid) => T.wa.send(cid, { text: 'Are you still there?' }), old.id);
  assert.deepEqual([late.ok, late.code], [false, 'window']);
  const before = meta.got.messages.length;
  const tpl = await run(async (cid) => { const r = await T.wa.send(cid, { template: { name: 'hello_again', lang: 'en', params: ['Old Chat'], text: 'Hello Old Chat, …' } }); await r.done; return T.store.waMessages.get(r.message.id); }, old.id);
  assert.deepEqual([tpl.status, tpl.type, tpl.text, tpl.template.params, meta.got.messages.length], ['sent', 'template', 'Hello Old Chat, …', ['Old Chat'], before + 1]);
  step('after 24 hours: normal reply is not sent, template is');

  // 8. No internet: the message waits on the phone and goes out by itself when the phone is online again.
  await context.setOffline(true);
  const waiting = await run(async (cid) => { const r = await T.wa.send(cid, { text: 'Written with no internet' }); await r.done; return r.message.id; }, known.id);
  assert.equal(await tick(waiting), 'clock');
  await context.setOffline(false);
  for (let i = 0; i < 150 && (await tick(waiting)) !== 'one'; i++) await page.waitForTimeout(100); // the app notices "online" by itself
  assert.equal(await tick(waiting), 'one');
  assert.equal(meta.got.messages.filter((m) => m.text && m.text.body === 'Written with no internet').length, 1);
  step('written offline: waits (clock), then sends by itself when online');

  // 9. Meta is down: stays queued, goes on the next round. Meta refuses: marked failed with the reason.
  meta.setDown(true);
  const held = await run(async (cid) => { const r = await T.wa.send(cid, { text: 'While WhatsApp is down' }); await r.done; return r.message.id; }, known.id);
  assert.equal(await tick(held), 'clock');
  meta.setDown(false);
  await run(() => T.wa.round());
  assert.equal(await tick(held), 'one');
  await meta.incoming(REFUSED, 'Not Allowed', { type: 'text', text: { body: 'Hi' } });
  await run(() => T.wa.pull());
  const refused = await run(async (cid) => { const r = await T.wa.send(cid, { text: 'This one is refused' }); await r.done; return T.store.waMessages.get(r.message.id); }, 'wac_' + REFUSED);
  assert.deepEqual([refused.status, refused.error.code, await tick(refused.id)], ['failed', 131030, 'failed']);
  step('WhatsApp down: waits and goes later; refused: marked failed with the reason');

  // 10. A file to send.
  const sentFile = await run(async (cid) => {
    const r = await T.wa.send(cid, { text: 'My profile', file: new File(['%PDF my own profile'], 'My profile.pdf', { type: 'application/pdf' }) });
    await r.done; return T.store.waMessages.get(r.message.id);
  }, known.id);
  assert.deepEqual([sentFile.status, sentFile.type, sentFile.media.name, sentFile.upload, meta.got.messages.at(-1).document.filename, meta.got.lastUploadBytes > 19], ['sent', 'document', 'My profile.pdf', undefined, 'My profile.pdf', true]);
  step('a file is uploaded and sent as a document');

  // 10b. Meta's limits: words with audio go as their own message, a big photo is made smaller, a long text is stopped.
  const lim = await run(async (cid) => {
    const n0 = (await T.wa.messagesFor(cid)).length;
    const a = await T.wa.send(cid, { text: 'Words with the audio', file: new File(['x'], 'a.mp3', { type: 'audio/mpeg' }) }); await a.done;
    const cv = document.createElement('canvas'); cv.width = 3000; cv.height = 2000; cv.getContext('2d').fillRect(0, 0, 3000, 2000);
    const png = await new Promise(ok => cv.toBlob(ok, 'image/png'));
    const big = new File([png, new Uint8Array(6 * 1024 * 1024)], 'photo.png', { type: 'image/png' }); // padding after the picture's end
    const p = await T.wa.send(cid, { text: 'A photo', file: big }); await p.done;
    const pic = await T.store.waMessages.get(p.message.id);
    const long = await T.wa.send(cid, { text: 'x'.repeat(4097) });
    const broken = await T.wa.send(cid, { file: new File([new Uint8Array(6 * 1024 * 1024)], 'b.jpg', { type: 'image/jpeg' }) });
    return { added: (await T.wa.messagesFor(cid)).length - n0, pic: [pic.status, pic.type, pic.media.mime, pic.media.name, pic.media.size < 5 * 1024 * 1024], long: long.code, broken: broken.code };
  }, known.id);
  assert.deepEqual(lim, { added: 3, pic: ['sent', 'image', 'image/jpeg', 'photo.jpg', true], long: 'long', broken: 'bigPicture' });
  assert.deepEqual(meta.got.messages.slice(-3).map((m) => [m.type, m.text ? m.text.body : (m[m.type].caption || '')]), [['audio', ''], ['text', 'Words with the audio'], ['image', 'A photo']]);
  step('audio with words, a photo over 5 MB and a too long text follow WhatsApp\'s limits');

  // 10c. A file Meta could not hand over at first is fetched after the next check, without opening it.
  await meta.incoming(KNOWN, 'Chana G', { type: 'document', document: { id: 'LATE1', mime_type: 'application/pdf', filename: 'Late.pdf' } });
  meta.addMedia('LATE1', Buffer.from('%PDF late'), 'application/pdf');
  await run(() => T.wa.pull());
  let late1 = null;
  for (let i = 0; i < 50 && !(late1 && late1.media.stored); i++) { await page.waitForTimeout(100); await run(() => T.wa.pull()); late1 = await run(async (cid) => (await T.wa.messagesFor(cid)).find(m => m.media && m.media.name === 'Late.pdf'), known.id); }
  assert.equal(late1.media.stored, true);
  step('a file that did not come at once is fetched by itself');

  // 10d. Deleted at the function (from the chat with Claude): the phone erases its copy, also when reading from the start.
  const goneId = late1.id;
  await fetch(fn.base + '/api/delete', { method: 'POST', headers: { 'X-ZugDesk-Key': KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: [goneId] }) });
  assert.equal(await run(async (id) => { await T.wa.pull(); T.wa.setConfig({ cursor: 0 }); await T.wa.pull(); return (await T.store.rawGet(T.store.waMessages, id)) || null; }, goneId), null);
  step('a message deleted at the function goes from the phone too');

  // 11. Backup, Replace-import and Reset know the new stores.
  const counts = await run(async () => {
    const n = (await T.store.waMessages.list()).length;
    const json = await T.store.exportAll();
    const inFile = json.data.waMessages.length, marks = json.data.waChats.length;
    await T.store.waMessages.remove((await T.store.waMessages.list())[0].id); // goes to Recently deleted
    const afterRemove = (await T.store.waMessages.list()).length;
    await T.wa.pull(); await T.wa.setConfig({ cursor: 0 }); await T.wa.pull();   // reading again does not bring it back
    const afterPull = (await T.store.waMessages.list()).length;
    await T.store.importAll(json, 'replace');
    const afterImport = (await T.store.waMessages.list()).length, cfg = T.wa.getConfig();
    return { n, inFile, marks, afterRemove, afterPull, afterImport, on: cfg.on, cursor: cfg.cursor, key: JSON.stringify(json).includes(cfg.key) };
  });
  assert.deepEqual(counts, { n: counts.n, inFile: counts.n, marks: 1, afterRemove: counts.n - 1, afterPull: counts.n - 1, afterImport: counts.n, on: true, cursor: 0, key: false });
  const reset = await run(async () => { await T.store.resetAll({ reseed: false }); return [(await T.store.waMessages.list()).length, T.wa.getConfig().on, T.wa.getConfig().cursor]; });
  assert.deepEqual(reset, [0, false, 0]);
  step('backup holds the messages (never the key); a deleted message stays deleted; Replace and Reset behave');

  assert.deepEqual(errors.filter((e) => !/Failed to load resource|net::ERR/.test(e)), []);
  assert.deepEqual(outside.filter((u) => !u.startsWith(fn.base)), []);
  step('no console errors; the only outside address used is the function');
} catch (e) { failed = e; } finally {
  await browser.close(); await app.close(); await fn.close(); await meta.close();
}
if (failed) { console.error('\nFAILED after: ' + (steps.at(-1) || 'start') + '\n', failed); process.exit(1); }
console.log(`\nWhatsApp round trip: ${steps.length} steps passed` + (fn.real ? ' (Google functions-framework)' : ''));
