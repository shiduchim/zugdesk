// Online copy (S8a): WHEN the phone sends its records to the Google Sheet, and the settings for it.
// Off by default; off = no request outside the app's own address. Single Mode only for now.
// Sync = ask the sheet what it holds (`state`), send rows whose updatedAt text differs, remove rows the
// phone no longer shows. No "sent" list is kept on the phone, so the sheet repairs itself after an import,
// a restore or a hand-spoiled sheet.
import * as store from './store.js';
import { isShadchan } from './mode.js';
import { COLUMNS, TABS, toRow, call, chunks, SyncError } from './sync-sheets.js';

export const SCRIPT_VERSION = 1; // the version in app/sync/zugdesk-sheet.gs this app expects
export const AVAILABLE = !isShadchan;
const AFTER_CHANGE_MS = 30000;
// With "Keep my devices the same" on, both devices hold the same records: either may send the sheet, and the sheet is
// sent only right after a device round (so a device never sends before it took the other device's changes).
function devOn() { try { return !!JSON.parse(localStorage.getItem(store.DEVSYNC_KEY) || '{}').on; } catch { return false; } }
const BACK_TO_FRONT_MS = 5 * 60000;

// ---------- settings (own localStorage entry; never inside a backup file) ----------
export function getConfig() {
  try { return { on: false, address: '', key: '', device: '', lastAt: null, error: '', question: null, ...JSON.parse(localStorage.getItem(store.SYNC_KEY) || '{}') }; }
  catch { return { on: false, address: '', key: '', device: '', lastAt: null, error: '', question: null }; }
}
export function setConfig(patch) {
  const next = { ...getConfig(), ...patch };
  try { localStorage.setItem(store.SYNC_KEY, JSON.stringify(next)); } catch {}
  tell();
  return next;
}
const hex = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map(b => b.toString(16).padStart(2, '0')).join('');
export function ensureKey() { const c = getConfig(); return c.key || setConfig({ key: hex(32) }).key; }
export function newKey() { return setConfig({ key: hex(32) }).key; }
export function deviceId() { const c = getConfig(); return c.device || setConfig({ device: 'dev_' + hex(8) }).device; }

// "Copy the script": the repo file with this phone's key put in.
export async function scriptText() {
  const res = await fetch('sync/zugdesk-sheet.gs', { cache: 'no-cache' });
  const src = await res.text();
  return src.replace("const KEY = 'PASTE_KEY_HERE';", `const KEY = '${ensureKey()}';`);
}

export function cleanAddress(s) { return String(s || '').trim(); }
export function addressLooksRight(s) { return /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(cleanAddress(s)); }

// ---------- status for Settings ----------
const listeners = new Set();
export function onStatus(fn) { listeners.add(fn); return () => listeners.delete(fn); }
let busy = false, progress = '';
function tell() { for (const fn of listeners) { try { fn(status()); } catch (e) { console.error(e); } } }
export function status() { return { ...getConfig(), busy, progress }; }

export const MESSAGES = {
  unreachable: 'Could not reach Google. Check the address and the internet, then try again.',
  timeout: 'Google took too long to answer. Try again in a minute.',
  key: 'The key does not match. Copy the script again, paste it into the sheet and deploy a new version.',
  busy: 'The sheet is busy. It will try again later.',
  old: 'The script in your sheet is old. Copy the script again and paste it in (steps below).',
  script: 'The script in your sheet reported a problem.',
  offline: 'No internet right now. It will send when the phone is online.',
  noAddress: 'Paste the web app address first.',
};
const errorText = (e) => e instanceof SyncError ? (MESSAGES[e.code] || MESSAGES.script) + (e.code === 'script' && e.message ? ` (${e.message})` : '') : MESSAGES.script;

export async function testConnection() {
  const c = getConfig();
  if (!c.address) return { ok: false, text: MESSAGES.noAddress };
  try {
    const r = await call(c.address, ensureKey(), 'ping');
    if ((r.version || 0) < SCRIPT_VERSION) return { ok: false, text: MESSAGES.old };
    return { ok: true, text: `Connected to “${r.sheet || 'your sheet'}”.` };
  } catch (e) { return { ok: false, text: errorText(e) }; }
}

// ---------- one Sync ----------
async function buildRows() {
  const all = {};
  for (const tab of TABS) all[tab] = (await store[tab].list()).filter(r => !r.demo); // demo never goes to the sheet
  const names = {
    contact: new Map(all.contacts.map(c => [c.id, store.displayName(c)])),
    person: new Map(all.people.map(p => [p.id, store.personName(p)])),
    folder: new Map(all.folders.map(f => [f.id, f.name || ''])),
  };
  return { all, names };
}

// opts: { tabs, allowOther, allowBig }. Returns { ok, sent, removed } or { ok:false, text } or { question }.
async function syncOnce(opts = {}) {
  const c = getConfig();
  if (!AVAILABLE || !c.on) return { ok: false, text: '' };
  if (!c.address) return { ok: false, text: MESSAGES.noAddress };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { ok: false, text: MESSAGES.offline, offline: true };
  const key = ensureKey(), device = deviceId();
  const tabs = opts.tabs && opts.tabs.length ? TABS.filter(t => opts.tabs.includes(t)) : TABS;
  const st = await call(c.address, key, 'state', { tabs });
  if ((st.version || 0) < SCRIPT_VERSION) return { ok: false, text: MESSAGES.old };
  if (st.lastDevice && st.lastDevice !== device && !opts.allowOther && !devOn()) {
    return { question: { kind: 'other', text: 'Another device is sending to this sheet. Send this phone’s records and make it the one that sends?' } };
  }
  const { all, names } = await buildRows();
  const plan = [];
  for (const tab of tabs) {
    const sheet = (st.tabs && st.tabs[tab]) || { header: [], ids: [] };
    const header = COLUMNS[tab];
    const same = sheet.header.length === header.length && sheet.header.every((x, i) => x === header[i]);
    const recs = all[tab];
    const here = new Set(recs.map(r => r.id));
    const there = new Map((sheet.ids || []).map(([id, up]) => [id, up]));
    const send = same ? recs.filter(r => there.get(r.id) !== String(r.updatedAt ?? '')) : recs;
    const removeIds = same ? [...there.keys()].filter(id => !here.has(id)) : [];
    // Safety stop: far fewer records here than in the sheet.
    const gone = same ? removeIds.length : Math.max(0, there.size - recs.length);
    if (gone > 20 && gone > there.size / 4 && !opts.allowBig) {
      return { question: { kind: 'big', text: `The phone has far fewer records than the sheet (${tab}: ${gone} would be taken out). Make the sheet match the phone?` } };
    }
    if (send.length || removeIds.length || !same) plan.push({ tab, header, replace: !same, rows: send.map(r => toRow(tab, r, names)), removeIds });
  }
  const calls = [];
  for (const p of plan) {
    const parts = chunks(p.rows);
    if (!parts.length) parts.push([]);
    parts.forEach((rows, i) => calls.push({ tab: p.tab, header: p.header, rows, replace: p.replace && i === 0, removeIds: i === parts.length - 1 ? p.removeIds : [] }));
  }
  let n = 0, sent = 0, removed = 0;
  for (const body of calls) {
    n++;
    if (calls.length > 2) { progress = `Uploading ${n} of ${calls.length}`; tell(); }
    await call(c.address, key, 'write', { ...body, device });
    sent += body.rows.length; removed += body.removeIds.length;
  }
  if (calls.length) await call(c.address, key, 'publish', { tabs: TABS });
  return { ok: true, sent, removed };
}

// One Sync at a time; a request while one runs waits and runs once after (with all the tabs asked for).
let running = null, again = null;
export function syncNow(opts = {}) {
  if (running) {
    again = again ? { ...again, ...opts, tabs: mergeTabs(again.tabs, opts.tabs) } : opts;
    return running;
  }
  running = (async () => {
    busy = true; progress = ''; tell();
    let r;
    try { r = await syncOnce(opts); }
    catch (e) { r = { ok: false, text: errorText(e), code: e && e.code }; }
    busy = false; progress = '';
    if (r.question) setConfig({ question: r.question });
    else if (r.ok) { setConfig({ lastAt: store.now(), error: '', question: null, note: '' }); if (!opts.noInbox) checkInbox(); }
    else if (r.text) setConfig({ error: r.text });
    else tell();
    return r;
  })().finally(() => {
    running = null;
    if (again) { const next = again; again = null; syncNow(next); }
  });
  return running;
}
const mergeTabs = (a, b) => (!a || !a.length || !b || !b.length) ? null : [...new Set([...a, ...b])];

// ---------- when it runs on its own ----------
let started = false, dirty = new Set(), timer = 0;
export function start({ notify = null } = {}) {
  if (started || !AVAILABLE) return;
  started = true;
  // A small line when sending starts failing (not again for the same problem, not for offline or busy).
  let shown = getConfig().error;
  onStatus((s) => {
    if (s.busy) return;
    if (s.error && s.error !== shown && s.error !== MESSAGES.offline && s.error !== MESSAGES.busy && notify) notify('Online copy: ' + s.error);
    shown = s.error;
  });
  const on = () => getConfig().on && !!getConfig().address && !devOn(); // with devices kept the same, devsync starts it
  if (on()) setTimeout(() => syncNow(), 3000); // when the app opens
  if (!devOn() && getConfig().address) setTimeout(() => checkInbox(), 4000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !on()) return;
    const last = getConfig().lastAt;
    if (!last || Date.now() - new Date(last).getTime() > BACK_TO_FRONT_MS) syncNow();
  });
  window.addEventListener('online', () => { if (on() && getConfig().error === MESSAGES.offline) syncNow(); });
  store.subscribe((ch) => {
    if (!ch || ch.store === 'prefs' || !getConfig().on) return;
    if (ch.store === '*' || !TABS.includes(ch.store)) { if (ch.store === '*') dirty.add('*'); else return; }
    else dirty.add(ch.store);
    if (!on()) return; // devices kept the same: sent after the next device round
    clearTimeout(timer);
    timer = setTimeout(() => {
      const tabs = dirty.has('*') ? null : [...dirty];
      dirty = new Set();
      syncNow({ tabs });
    }, AFTER_CHANGE_MS);
  });
}

// Claude's updates (S8b): one small question to the script; never stops a Sync.
export function checkInbox() {
  if (!AVAILABLE) return Promise.resolve({ ok: false });
  return import('./inbox.js').then(async (m) => {
    const r = await m.check();
    if (m.pending().length && !m.askFirst()) await (await import('../pages/claude-import.js')).autoAdd(m);
    return r;
  }).catch(e => { console.error(e); return { ok: false }; });
}

// Called by devsync after each good round (devices kept the same): send the sheet if something changed, then the inbox.
export async function afterDeviceRound(r = {}) {
  if (!AVAILABLE) return;
  const c = getConfig();
  if (c.on && c.address && (dirty.size || (r.pulled && r.pulled.total) || !c.lastAt)) {
    const tabs = dirty.has('*') || (r.pulled && r.pulled.total) || !c.lastAt ? null : [...dirty];
    dirty = new Set();
    await syncNow({ tabs, noInbox: true });
  }
  if (c.address) await checkInbox();
}
