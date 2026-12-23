// WhatsApp pages in a real browser (O1 Messages + O2 Settings → WhatsApp), with the pretend Meta and the function.
// Run: node tests/whatsapp/pages.mjs   (add SHOTS=folder to save screenshots at 360 and 390 px)
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startMeta, startFunction, startApp, KEY } from './harness.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');

const KNOWN = '972501110001', UNKNOWN = '972502220002', OLD = '972503330003';
const PROFILE_HE = 'שם: שרה לוי\nגיל: 22\nגובה: 1.63\nסמינר: בית יעקב ירושלים\nעיר: בני ברק\nמחפשת: בן תורה רציני';
const SHOTS = process.env.SHOTS || '';
const steps = [];
const step = (name) => { steps.push(name); console.log('ok  ' + name); };

const meta = await startMeta(), fn = await startFunction(meta.base), app = await startApp();
meta.setHook(fn.base);
const browser = await chromium.launch();
let failed = null;
try {
  const context = await browser.newContext({ viewport: { width: 360, height: 760 }, serviceWorkers: 'block' });
  const page = await context.newPage();
  const errors = [], outside = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('request', (r) => { if (!r.url().startsWith(app.base) && !/^(data|blob):/.test(r.url())) outside.push(r.url()); });
  const go = async (hash) => { await page.evaluate((x) => { location.hash = x; }, hash); await page.waitForTimeout(400); };
  const navIds = () => page.$$eval('#nav a', (as) => as.map((a) => a.dataset.id));
  const noSideScroll = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  const shot = async (name) => { if (!SHOTS) return; for (const w of [360, 390]) { await page.setViewportSize({ width: w, height: 760 }); await page.waitForTimeout(150); await page.screenshot({ path: `${SHOTS}/${name}-${w}.png` }); } await page.setViewportSize({ width: 360, height: 760 }); };

  await page.goto(app.base + '/index.html#/home');
  await page.waitForSelector('#nav a');
  await page.evaluate(async () => {
    window.T = { wa: await import('/js/wa.js'), store: await import('/js/store.js') };
    await T.store.contacts.save({ id: 'c_known', firstName: 'Chana', lastName: 'Gold', name: 'Chana Gold', phone: '00972501110001', roles: ['shadchan'] });
  });

  // 1. Off: five places, Messages says it is off, nothing leaves the app.
  assert.deepEqual(await navIds(), ['nav.home', 'nav.contacts', 'nav.people', 'nav.shidduchim', 'nav.profile']);
  await go('#/messages');
  await page.waitForSelector('[data-id="messages.off"]');
  assert.deepEqual(outside, []);
  step('off: five places in the bar, Messages says WhatsApp is off, no outside request');

  // 2. Settings → WhatsApp: cannot switch on without an address; address + key + test; switch on.
  await go('#/settings');
  await page.click('[data-id="settings.whatsapp"] > summary');
  await page.click('[data-id="settings.wa-on"] input');
  assert.equal(await page.isChecked('[data-id="settings.wa-on"] input'), false);
  await page.click('[data-id="settings.wa-connection"] > summary');
  await page.fill('[data-id="settings.wa-address"]', fn.base);
  await page.press('[data-id="settings.wa-address"]', 'Tab');
  // A key made on another device: a wrong one is refused, a right one is kept.
  await page.fill('[data-id="settings.wa-other-key"]', 'not a key');
  await page.click('[data-id="settings.wa-use-key"]');
  assert.notEqual(await page.evaluate(() => T.wa.getConfig().key), 'not a key');
  await page.fill('[data-id="settings.wa-other-key"]', 'ab'.repeat(32));
  await page.click('[data-id="settings.wa-use-key"]');
  assert.equal(await page.evaluate(() => T.wa.getConfig().key), 'ab'.repeat(32));
  await page.evaluate((k) => T.wa.setConfig({ key: k }), KEY); // the key the pretend function was given
  await page.click('[data-id="settings.wa-test-btn"]');
  await page.waitForFunction(() => /Connected/.test(document.querySelector('[data-id="settings.wa-test-result"]').textContent));
  await page.click('[data-id="settings.wa-on"] input');
  await page.waitForFunction(() => /^On/.test(document.querySelector('[data-id="settings.wa-status"]').textContent));
  assert.deepEqual(await navIds(), ['nav.home', 'nav.messages', 'nav.contacts', 'nav.people', 'nav.shidduchim', 'nav.profile']);
  assert.ok(await noSideScroll());
  await page.click('[data-id="settings.wa-test-msg"] > summary');
  await page.click('[data-id="settings.wa-steps"] > summary');
  await shot('settings-whatsapp');
  step('Settings: on needs an address; Test the connection says Connected; Messages is next to Home, My Profile stays');

  // 3. The bar switch takes Messages out and puts it back.
  await page.click('[data-id="settings.wa-tab"] input');
  assert.equal((await navIds()).includes('nav.messages'), false);
  await page.click('[data-id="settings.wa-tab"] input');
  assert.equal((await navIds())[1], 'nav.messages');
  step('"Show Messages in the bottom bar" works both ways');

  // 4. Test message from Settings (Meta's hello_world).
  await page.fill('[data-id="settings.wa-test-number"]', '00' + KNOWN);
  await page.click('[data-id="settings.wa-test-send"]');
  await page.waitForFunction(() => /Test message sent/.test(document.querySelector('#toast')?.textContent || ''));
  assert.equal(meta.got.messages.at(-1).template.name, 'hello_world');
  step('Send test message sends Meta\'s Hello World');

  // 5. Messages come in: list, unread, New, search.
  await meta.incoming(KNOWN, 'Chana G', { type: 'text', text: { body: 'Hello, I have an idea for you' } });
  await meta.incoming(KNOWN, 'Chana G', { type: 'text', text: { body: PROFILE_HE } });
  await meta.incoming(UNKNOWN, 'Leah W', { type: 'contacts', contacts: [{ name: { formatted_name: 'Mrs. Rivka Stern' }, phones: [{ wa_id: '972504440004', type: 'CELL' }] }] });
  meta.addMedia('MEDIA9', Buffer.from('%PDF-1.4 pretend profile file'), 'application/pdf');
  await meta.incoming(UNKNOWN, 'Leah W', { type: 'document', document: { id: 'MEDIA9', mime_type: 'application/pdf', filename: 'Dovid Klein.pdf' } });
  await meta.incoming(OLD, 'Old Chat', { type: 'text', text: { body: 'Message from two days ago' } }, Date.now() - 50 * 3600000);
  await go('#/messages');
  await page.click('[data-id="messages.check-btn"]');
  await page.waitForFunction(() => document.querySelectorAll('[data-id="messages.row"]').length === 3);
  assert.equal(await page.textContent('[data-id="nav.messages-count"]'), '5');
  await page.click('[data-id="messages.tab-new"]');
  assert.equal(await page.locator('[data-id="messages.row"]').count(), 2);
  await shot('messages-new');
  await page.click('[data-id="messages.tab-all"]');
  await page.fill('[data-id="messages.search"]', 'chana');
  assert.equal(await page.locator('[data-id="messages.row"]').count(), 1);
  await page.fill('[data-id="messages.search"]', '');
  assert.ok(await noSideScroll());
  await shot('messages-list');
  step('list: three chats, unread count on the icon, New shows the two unknown numbers, search works');

  // 6. A known chat: labels, reply, ticks, Add as idea.
  await go('#/messages/wac_' + KNOWN);
  await page.waitForSelector('[data-id="messages.msg-in"]');
  assert.deepEqual(await page.$$eval('[data-id="messages.kind"]', (b) => b.map((x) => x.textContent)), ['Chat', 'Profile']);
  await page.waitForFunction(() => /Free replies until/.test(document.querySelector('[data-id="messages.window-note"]').textContent));
  await page.fill('[data-id="messages.reply-text"]', 'Thank you, please send more details');
  await page.click('[data-id="messages.send"]');
  for (let i = 0; i < 100 && !(meta.got.messages.at(-1).text || {}).body; i++) await page.waitForTimeout(50);
  assert.equal(meta.got.messages.at(-1).text.body, 'Thank you, please send more details');
  assert.equal(await page.inputValue('[data-id="messages.reply-text"]'), '');
  const out = meta.got.messages.at(-1);
  await meta.status(out.id, 'read', KNOWN);
  await page.evaluate(() => T.wa.pull());
  await page.waitForSelector('.wa-tick.read');
  assert.equal(await page.textContent('[data-id="nav.messages-count"]').then((t) => t), '3');
  assert.ok(await noSideScroll());
  await shot('messages-chat');
  await page.click('[data-id="messages.add-idea"]');
  await page.waitForFunction(() => location.hash.startsWith('#/people/new/from/'));
  const src = await page.evaluate(async () => (await T.store.sources.list()).find((s) => s.waMessageId));
  assert.ok(src.text.includes('שרה לוי') && src.sender === 'Chana Gold' && src.senderContactId === 'c_known');
  await go('#/messages/wac_' + KNOWN);
  await page.waitForSelector('[data-id="messages.idea-open"]');
  step('chat: labels, free-reply note, reply goes out, blue ticks, Add as idea opens Add Person with the original');

  // 7. Unknown sender: contact card -> Add shadchan (name + number filled in); the PDF opens; Add as idea keeps the file.
  await go('#/messages/wac_' + UNKNOWN);
  await page.waitForSelector('[data-id="messages.add-card"]');
  await page.click('[data-id="messages.add-card"]');
  await page.waitForFunction(() => location.hash === '#/contacts/new');
  await page.waitForSelector('#cf-name');
  assert.deepEqual([await page.inputValue('#cf-name'), await page.inputValue('#cf-phone')], ['Mrs. Rivka Stern', '00972504440004']);
  await page.click('[data-id="shadchan.form"] button[type=submit], [data-id="shadchan.save"]').catch(async () => { await page.evaluate(() => document.querySelector('[data-id="shadchan.form"]').requestSubmit()); });
  await page.waitForFunction(() => location.hash.startsWith('#/contacts/c_'));
  const filed = await page.evaluate(async () => (await T.store.waMessages.list()).find((m) => m.type === 'contacts').filed);
  assert.ok(filed && filed.contactId);
  await go('#/messages/wac_' + UNKNOWN);
  await page.waitForSelector('[data-id="messages.card-open"]');
  const atts = await page.evaluate(async () => (await T.store.attachments.list()).length);
  await page.locator('[data-id="messages.add-idea"]').click();
  await page.waitForFunction(() => location.hash.startsWith('#/people/new/from/'));
  const att = await page.evaluate(async () => (await T.store.attachments.list()).find((a) => a.name === 'Dovid Klein.pdf'));
  assert.ok(att && att.sourceId && att.dataUrl.startsWith('data:application/pdf') && (await page.evaluate(async () => (await T.store.attachments.list()).length)) === atts + 1);
  step('unknown sender: Add shadchan fills name and number and marks the card added; a PDF profile is copied into the idea\'s files');

  // 8. After 24 hours: SMS first, template with cost.
  await go('#/messages/wac_' + OLD);
  await page.waitForSelector('[data-id="messages.closed"]');
  assert.match(await page.getAttribute('[data-id="messages.sms"]', 'href'), /^sms:00972503330003\?body=/);
  assert.match(await page.textContent('[data-id="messages.template"]'), /about 4 cents/);
  assert.ok(await noSideScroll());
  await shot('messages-closed');
  await page.click('[data-id="messages.template"]');
  await page.click('[data-id="messages.template-sheet.send"]');
  await page.waitForFunction(() => /Template sent/.test(document.querySelector('#toast')?.textContent || ''));
  assert.equal(meta.got.messages.at(-1).to, OLD);
  step('after 24 hours: free SMS button first; template shows its cost and sends');

  // 9. Switching off: no requests while off, the bar is five places again.
  await go('#/settings');
  await page.click('[data-id="settings.whatsapp"] > summary');
  await page.click('[data-id="settings.wa-on"] input');
  assert.equal((await navIds()).length, 5);
  const before = outside.length;
  await go('#/messages');
  await page.click('[data-id="messages.check-btn"]');
  await page.waitForTimeout(300);
  assert.equal(outside.length, before);
  step('switched off again: five places, no request');

  // A sent SVG can hold code: it is saved, never opened inside ZugDesk.
  await page.evaluate(() => T.wa.setConfig({ on: true }));
  meta.addMedia('SVG1', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), 'image/svg+xml');
  await meta.incoming('972507770007', 'Svg Sender', { type: 'document', document: { id: 'SVG1', mime_type: 'image/svg+xml', filename: 'pic.svg' } });
  await page.evaluate(() => T.wa.pull());
  await go('#/messages/wac_972507770007');
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 5000 }), page.click('[data-id="messages.open-file"]')]);
  assert.equal(dl.suggestedFilename(), 'pic.svg');
  step('a file that could hold code is saved, not opened inside the app');

  assert.deepEqual(errors.filter((e) => !/Failed to load resource|net::ERR/.test(e)), []);
  assert.deepEqual(outside.filter((u) => !u.startsWith(fn.base)), []);
  step('no console errors; the only outside address used is the function');
} catch (e) { failed = e; } finally {
  await browser.close(); await app.close(); await fn.close(); await meta.close();
}
if (failed) { console.error('\nFAILED after: ' + (steps.at(-1) || 'start') + '\n', failed); process.exit(1); }
console.log(`\nWhatsApp pages: ${steps.length} steps passed`);
