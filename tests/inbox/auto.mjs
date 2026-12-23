// Claude's updates add themselves after a Sync (made-up names only). Run: node tests/inbox/auto.mjs  (SHOTS=folder for pictures)
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startApp } from '../whatsapp/harness.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');
const SHOTS = process.env.SHOTS || '';
const step = (n) => console.log('ok  ' + n);
const app = await startApp(), browser = await chromium.launch();
const SCRIPT = 'https://script.google.com/macros/s/fake/exec';
let files = [], failed = null;

const FIRST = 'ZUGDESK 4\n[Single]\nName: דבורה\nKind: Girl\nAge: 30\nPhone: 0501112222\nJob: Teacher\nAbout: Likes hiking.\nEND';
const DATES = `ZUGDESK 5
[Single]
Name: דבורה
Kind: Girl
Age: 30
Phone: 0501112222
About: Likes hiking.
[Date]
Pair: Me and דבורה
When: (last week)
Where: Mall, Haifa
Status: Happened
Text: First meeting
[Date]
Pair: Me and דבורה
Where: Mall, Haifa
Status: Happened
[Date]
Pair: Me and דבורה
When: 2026-01-15 (today)
Where: Cafe, Netanya
Status: Happened
[Update]
Pair: Me and דבורה
Who: דבורה
Answer: No
Text: Wants a city
END`;
try {
  const ctx = await browser.newContext({ viewport: { width: 360, height: 760 }, serviceWorkers: 'block' });
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.route(SCRIPT + '**', (r) => {
    const body = JSON.parse(r.request().postData() || '{}');
    const out = files; if (body.action === 'inbox') files = [];
    return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, files: body.action === 'inbox' ? out : [], moved: [] }) });
  });
  await page.goto(app.base + '/index.html#/home');
  await page.waitForSelector('#nav a');
  await page.evaluate(async (address) => {
    window.S = await import('/js/store.js'); window.Y = await import('/js/sync.js'); window.IB = await import('/js/inbox.js');
    localStorage.setItem(S.SYNC_KEY, JSON.stringify({ address, key: 'k', on: false }));
    window.all = async () => { const o = {}; for (const k of ['people', 'offers', 'tries', 'dateEvents', 'stageEvents', 'notes', 'sources']) o[k] = await S[k].list(); return o; };
  }, SCRIPT);
  const send = async (id, text) => { files = [{ id, name: 'ZugDesk update', text }]; await page.evaluate(() => Y.checkInbox()); await page.waitForTimeout(250); };
  const all = () => page.evaluate(() => all());
  const line = () => page.$('[data-id="home.claude-inbox"]');
  const go = async (x) => { await page.evaluate((y) => { location.hash = y; }, x); await page.waitForTimeout(500); };
  const shot = async (n) => { assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), n + ' side scroll'); if (SHOTS) for (const w of [360, 390]) { await page.setViewportSize({ width: w, height: 760 }); await page.screenshot({ path: `${SHOTS}/${n}-${w}.png` }); } };

  await send('f1', FIRST);
  let d = await all();
  assert.equal(d.people.length, 1); assert.equal(d.offers.length, 0); assert.equal(await line(), null);
  step('a new single is added with no tap');
  const before = d;

  await send('f2', DATES);
  d = await all();
  assert.equal(d.people.length, 1); assert.equal(d.people[0].about, before.people[0].about);
  assert.equal(d.people[0].contactCards.length, 1);
  assert.equal(d.offers.length, 1); assert.equal(d.offers[0].status, 'ended');
  assert.deepEqual([d.tries[0].phase, d.tries[0].endedBy, d.tries[0].myAnswer, d.tries[0].theirAnswer], ['ended', 'them', 'Yes', 'No']);
  const dt = d.dateEvents.sort((a, b) => a.n - b.n);
  assert.deepEqual(dt.map(x => [x.n, x.when, x.where, x.status]), [[1, '', 'Mall, Haifa', 'Happened'], [2, '', 'Mall, Haifa', 'Happened'], [3, '2026-01-15', 'Cafe, Netanya', 'Happened']]);
  assert.match(dt[0].feedback, /last week[\s\S]*First meeting/);
  step('same person: three dates and a No go to Shidduchim, Ended; nobody doubled');

  await page.evaluate(() => Y.checkInbox());
  await send('f2', DATES); // the same file offered again
  assert.equal((await all()).dateEvents.length, 3);
  step('the same file again adds nothing');

  await go('#/home');
  assert.equal(await page.evaluate(() => /From Claude/.test(document.querySelector('[data-id="home.notes"]').textContent)), false);
  const allBtn = await page.$('[data-id="home.notes-all"]'); if (allBtn) { await allBtn.click(); }
  assert.equal(await page.evaluate(() => /From Claude/.test(document.querySelector('[data-id="home.notes"]').textContent)), false);
  await shot('home');
  const tab = await page.$('[data-tab="history"], [data-id="home.tab-history"]'); if (tab) await tab.click();
  assert.match(await page.textContent('[data-id="home.history"]').catch(() => page.textContent('.home-hist')), /From Claude/);
  await shot('history');
  step('not among the notes on Home; it is in History');

  await go('#/shidduchim'); await shot('shidduchim');
  await go(`#/shidduchim/${encodeURIComponent(d.offers[0].id)}/dates`); await shot('dates');
  await page.click('[data-id="shidduch.date"] >> nth=2'); await page.waitForSelector('[data-id="shidduch.date-form"]');
  await page.fill('[data-id="shidduch.date-feedback"]', 'Nice talk'); await page.click('[data-id="shidduch.date-save"]'); await page.waitForTimeout(300);
  const d3 = (await all()).dateEvents.find(x => x.n === 3);
  assert.deepEqual([d3.when, d3.feedback], ['2026-01-15', 'Nice talk']);
  step('a day without a time is kept when the date is edited');

  assert.equal(d.tries[0].endedReason, 'Wants a city');
  await go('#/shidduchim'); await page.click('text=Ended'); await page.waitForSelector('text=Reason: Wants a city'); await shot('ended');
  await page.evaluate(async () => { const t = (await S.tries.list())[0]; await S.tries.save({ ...t, endedReason: '' }); });
  const LATE = 'ZUGDESK 5\n[Update]\nPair: Me and דבורה\nWho: דבורה\nAnswer: No\nText: Too far\nEND';
  await send('r1', LATE); assert.equal((await all()).tries[0].endedReason, 'Too far'); assert.equal(await line(), null);
  await send('r1b', LATE); assert.equal(await line(), null); // the same reason twice: quiet
  await send('r2', LATE.replace('Too far', 'Other')); assert.equal((await all()).tries[0].endedReason, 'Too far');
  await page.evaluate(() => IB.finish(['r2']));
  step('the reason shows in Ended; a late reason fills an empty one only');

  await send('f3', DATES); // new file, shidduch already ended
  assert.equal((await all()).dateEvents.length, 3);
  await go('#/home'); assert.match(await (await line()).textContent(), /already ended/);
  await shot('waiting');
  await page.evaluate(() => IB.finish(['f3']));
  await send('f4', FIRST.replace('0501112222', '0509998888'));
  assert.equal((await all()).people[0].contactCards.length, 1);
  assert.match(await (await line()).textContent(), /different phone/);
  await page.evaluate(() => IB.finish(['f4']));
  step('not certain: nothing is added, Home says why');

  await page.waitForTimeout(8500); // older toasts gone
  const was = await all();
  await send('f5', DATES.replaceAll('דבורה', 'Malka Test').replace('0501112222', '0503334444'));
  assert.equal((await all()).offers.length, 2);
  await page.click('text=Undo'); await page.waitForTimeout(500);
  const now = await all();
  for (const k of Object.keys(was)) assert.equal(now[k].length, was[k].length, 'undo ' + k);
  step('Undo takes out the person, the shidduch and its dates');

  await page.evaluate(() => IB.setAskFirst(true));
  await send('f6', DATES.replaceAll('דבורה', 'Malka Test').replace('0501112222', '0503334444'));
  assert.equal((await all()).offers.length, 1);
  await page.click('[data-id="home.claude-inbox-open"]'); await page.waitForSelector('dialog[data-id="bulk"]'); await shot('preview');
  assert.match(await page.textContent('dialog[data-id="bulk"]'), /new shidduch with Malka Test/);
  await page.click('[data-id="bulk.save"]'); await page.waitForTimeout(500);
  const last = await all();
  assert.equal(last.offers.length, 2); assert.equal(last.dateEvents.length, 6);
  step('Ask me first: waits, and Add all does the same');

  // stopped halfway: never added twice by itself
  await page.evaluate(() => { IB.setAskFirst(false); const k = 'zugdesk.inbox.single', s = JSON.parse(localStorage.getItem(k)); s.items = [{ id: 'f7', text: 'ZUGDESK 5\n[Single]\nName: Zelda T\nKind: Girl\nEND', started: true }]; localStorage.setItem(k, JSON.stringify(s)); });
  await page.evaluate(() => Y.checkInbox());
  assert.equal((await all()).people.length, 2);
  step('an add that stopped halfway waits for the owner');
  await go('#/settings'); assert.ok(await page.$('[data-id="settings.online-inbox-ask"]'));
  await page.evaluate(() => { for (let e = document.querySelector('[data-id="settings.online-inbox-ask"]'); e; e = e.parentElement) if (e.tagName === 'DETAILS') e.open = true; document.querySelector('[data-id="settings.online-inbox-ask"]').scrollIntoView({ block: 'center' }); });
  await shot('settings');
  assert.deepEqual(errors, []);
  step('no errors on the page');
} catch (e) { failed = e; }
await browser.close(); await app.close();
if (failed) { console.error(failed); process.exit(1); }
