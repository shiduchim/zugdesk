// Keep my devices the same (S9a): phone and computer stay in step on their own.
// One locked file in the owner's own Drive (through the same Apps Script as the online copy, S8a).
// A round: ask the script for the file's number (rev). Moved → take the file, unlock it, Merge it in
// (changed last wins, as with a backup file). Changed here → lock this device's records and save them.
// Another device saved in between → the save is refused, so take its file, merge, and try again.
//
// The file is locked on the device with the sync password. The password itself is never kept: only a key
// made from it, which cannot be read back out, in this device's own small database (never in a backup).
// Settings (prefs), the online-copy settings and attached files are not in the file (S9c).
import * as store from './store.js';
import { call, SyncError } from './sync-sheets.js';
import { getConfig as sheetConfig, setConfig as setSheetConfig, addressLooksRight, cleanAddress } from './sync.js';
import { lockWithKey, unlockWithKey, keyForSync, newSalt, canLock } from './backup.js';

export const SCRIPT_VERSION = 2;
const AFTER_CHANGE_MS = 30000;
const BACK_TO_FRONT_MS = 5 * 60000;
const CHECK_EVERY_MS = 5 * 60000;
const CLOCK_SLACK_MS = 2 * 60000;
const KEEP_CLASHES = 200;

// ---------- settings (own localStorage entry; never inside a backup file) ----------
const DEFAULTS = { on: false, lastRev: 0, lastAt: null, dirty: true, device: '', error: '', note: '', needPassword: false };
export function getConfig() {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(store.DEVSYNC_KEY) || '{}') }; }
  catch { return { ...DEFAULTS }; }
}
export function setConfig(patch) {
  const next = { ...getConfig(), ...patch };
  try { localStorage.setItem(store.DEVSYNC_KEY, JSON.stringify(next)); } catch {}
  tell();
  return next;
}
const hex = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map(b => b.toString(16).padStart(2, '0')).join('');
function deviceId() { const c = getConfig(); return c.device || setConfig({ device: 'dev_' + hex(8) }).device; }
export const connected = () => { const s = sheetConfig(); return !!(s.address && s.key); };

// ---------- this device's own small database: the key and the "Changed on both devices" list ----------
let dbp = null;
function db() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open('zugdesk-devsync', 1);
    req.onupgradeneeded = () => { req.result.createObjectStore('kv'); req.result.createObjectStore('clashes', { keyPath: 'id' }); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { dbp = null; reject(req.error); };
  });
  return dbp;
}
async function run(storeName, mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(storeName, mode);
    const req = fn(t.objectStore(storeName));
    t.oncomplete = () => resolve(req && req.result);
    t.onerror = () => reject(t.error);
  });
}
const getLock = () => run('kv', 'readonly', s => s.get('lock'));           // { key: CryptoKey, salt }
const setLock = (v) => run('kv', 'readwrite', s => s.put(v, 'lock'));
const dropLock = () => run('kv', 'readwrite', s => s.delete('lock'));
export async function hasPassword() { try { return !!(await getLock()); } catch { return false; } }

export async function listClashes() {
  const all = (await run('clashes', 'readonly', s => s.getAll())) || [];
  return all.sort((a, b) => b.at.localeCompare(a.at));
}
async function keepClashes(list) {
  if (!list.length) return;
  const at = store.now();
  await run('clashes', 'readwrite', s => { for (const c of list) s.put({ id: 'cl_' + hex(8), at, ...c }); return null; });
  const all = await listClashes();
  if (all.length > KEEP_CLASHES) await run('clashes', 'readwrite', s => { for (const c of all.slice(KEEP_CLASHES)) s.delete(c.id); return null; });
}
export async function restoreClash(id) {
  const c = await run('clashes', 'readonly', s => s.get(id));
  if (!c) return false;
  await store.restoreCopy(c.db, c.store, c.lost);
  await run('clashes', 'readwrite', s => s.delete(id));
  tell();
  return true;
}
export async function clearClashes() { await run('clashes', 'readwrite', s => s.clear()); tell(); }

// ---------- connection code: the script's address and key, to paste on the other device ----------
const CODE_START = 'ZUGDESK-JOIN-1:';
export function connectionCode() {
  const s = sheetConfig();
  if (!s.address || !s.key) return '';
  return CODE_START + btoa(JSON.stringify({ a: s.address, k: s.key }));
}
export function readCode(text) {
  const t = String(text || '').replace(/\s+/g, '');
  const i = t.indexOf(CODE_START);
  if (i < 0) return null;
  try {
    const o = JSON.parse(atob(t.slice(i + CODE_START.length)));
    const a = cleanAddress(o.a), k = String(o.k || '');
    if (!addressLooksRight(a) || !/^[0-9a-f]{64}$/.test(k)) return null;
    return { address: a, key: k };
  } catch { return null; }
}
export function useCode(parsed) { setSheetConfig({ address: parsed.address, key: parsed.key, error: '' }); }

// ---------- status for Settings ----------
const listeners = new Set();
export function onStatus(fn) { listeners.add(fn); return () => listeners.delete(fn); }
let busy = false;
function tell() { for (const fn of listeners) { try { fn(status()); } catch (e) { console.error(e); } } }
export function status() { return { ...getConfig(), busy }; }

export const MESSAGES = {
  unreachable: 'Could not reach Google. Check the internet, then try again.',
  timeout: 'Google took too long to answer. Try again in a minute.',
  key: 'The key does not match. On the device that works: Add another device, and join again here with the new code.',
  busy: 'Your sheet is busy. It will try again later.',
  old: 'The script in your sheet is old. Settings → Online (my Google) → Connection → Copy the script, paste it in and deploy a new version (steps there).',
  script: 'The script in your sheet reported a problem.',
  offline: 'No internet right now. It will catch up when this device is online.',
  noAddress: 'Not connected yet. Set up the online copy, or join with a code from your other device.',
  clock: 'This device’s clock is wrong (more than 2 minutes off). Set the date and time to automatic, then tap Sync now.',
  password: 'Type your sync password again (it was changed on the other device, or it is not saved here).',
  wrongPassword: 'That password does not open your devices’ file. Try again.',
  newer: 'Your other device has a newer app. Update this app first (close it and open it again), then Sync now.',
  noLock: 'This browser cannot lock files. Try Chrome or a newer Safari.',
};
const errorText = (e) => e instanceof SyncError ? (MESSAGES[e.code] || MESSAGES.script) + (e.code === 'script' && e.message ? ` (${e.message})` : '') : (e && MESSAGES[e.message]) || MESSAGES.script;
const fail = (code) => Object.assign(new Error(code), { code });

async function head() {
  const s = sheetConfig();
  if (!s.address || !s.key) throw fail('noAddress');
  const t0 = Date.now();
  const h = await call(s.address, s.key, 'syncHead');
  const t1 = Date.now();
  if ((h.version || 0) < SCRIPT_VERSION || typeof h.rev !== 'number') throw fail('old');
  const server = Date.parse(h.serverTime || '');
  if (server && Math.abs(server - (t0 + t1) / 2) > CLOCK_SLACK_MS) throw fail('clock');
  return h;
}
async function fetchFile() {
  const s = sheetConfig();
  const g = await call(s.address, s.key, 'syncGet');
  if (!g.rev || !g.blob) return { rev: 0, file: null };
  return { rev: g.rev, file: JSON.parse(g.blob) };
}

// What Settings needs before switching on: is there a file yet (then the password must open it)?
export async function remoteInfo() {
  try { const h = await head(); return { ok: true, rev: h.rev }; }
  catch (e) { return { ok: false, text: errorText(e) }; }
}

// Makes the key from the password. With a file, it must open it. Without one, a new salt starts the file.
export async function setPassword(password) {
  if (!canLock()) return { ok: false, text: MESSAGES.noLock };
  try {
    await head();
    const { file } = await fetchFile();
    const salt = file ? file.kdf && file.kdf.salt : newSalt();
    const key = await keyForSync(password, salt);
    if (file) { try { await unlockWithKey(file, key); } catch (e) { if (e.message === 'wrong-password') return { ok: false, text: MESSAGES.wrongPassword }; throw e; } }
    await setLock({ key, salt });
    setConfig({ needPassword: false, error: '' });
    return { ok: true, existing: !!file };
  } catch (e) { return { ok: false, text: errorText(e) }; }
}

// Forgot the password: a new one starts the file again from THIS device's records (the old file cannot be opened).
// The other devices then ask for the new password; what they changed meanwhile is merged in and sent after.
export async function startOver(password) {
  if (!canLock()) return { ok: false, text: MESSAGES.noLock };
  try {
    const h = await head();
    const salt = newSalt();
    const key = await keyForSync(password, salt);
    const json = await store.exportForSync();
    const blob = await lockWithKey(json, key, salt);
    const s = sheetConfig();
    const put = await call(s.address, s.key, 'syncPut', { baseRev: h.rev, blob: JSON.stringify(blob), schema: `${json.schemaVersion}.${json.shadchan.schemaVersion}`, device: deviceId() });
    await setLock({ key, salt });
    setConfig({ on: true, lastRev: put.rev, lastAt: store.now(), dirty: false, needPassword: false, error: '', note: '' });
    return { ok: true };
  } catch (e) { return { ok: false, text: errorText(e) }; }
}

// ---------- one round ----------
let applying = false;
async function roundOnce() {
  const c = getConfig();
  if (!c.on) return { ok: false, text: '' };
  if (!connected()) return { ok: false, text: MESSAGES.noAddress };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { ok: false, text: MESSAGES.offline, offline: true };
  const started = store.now();
  const lock = await getLock();
  if (!lock) throw fail('password');
  const s = sheetConfig();
  let h = await head();
  let pulled = null, pushed = false;
  for (let attempt = 0; attempt < 3; attempt++) {
    let rev = getConfig().lastRev;
    if (h.rev > 0 && h.rev !== rev) {
      const got = await fetchFile();
      if (got.file) {
        if (!got.file.kdf || got.file.kdf.salt !== lock.salt) { await dropLock(); throw fail('password'); }
        let json;
        try { json = await unlockWithKey(got.file, lock.key); }
        catch (e) { if (e.message === 'wrong-password') { await dropLock(); throw fail('password'); } throw e; }
        if (store.validateBackup(json)) throw fail('newer'); // an older app never pushes over a newer one's file
        applying = true;
        let r;
        try { r = await store.importAll(json, 'merge', { skipPrefs: true, since: getConfig().lastAt, from: 'devsync' }); }
        finally { applying = false; }
        await keepClashes(r.clashes.map(x => ({ db: x.db, store: x.store, lost: x.lost, keptAt: x.kept.updatedAt || '' })));
        pulled = { total: (pulled ? pulled.total : 0) + r.changed, clashes: (pulled ? pulled.clashes : 0) + r.clashes.length };
        if (r.keptHere) setConfig({ dirty: true }); // newer things here than in the file: send them
      }
      rev = got.rev;
      setConfig({ lastRev: rev });
    }
    if (!getConfig().dirty && h.rev > 0) break;
    setConfig({ dirty: false }); // a change while sending sets it again
    const json = await store.exportForSync();
    const blob = await lockWithKey(json, lock.key, lock.salt);
    try {
      const put = await call(s.address, s.key, 'syncPut', { baseRev: rev, blob: JSON.stringify(blob), schema: `${json.schemaVersion}.${json.shadchan.schemaVersion}`, device: deviceId() });
      setConfig({ lastRev: put.rev });
      pushed = true;
      break;
    } catch (e) {
      setConfig({ dirty: true });
      if (!(e instanceof SyncError) || e.code !== 'moved') throw e;
      h = { rev: e.rev || -1 }; // another device saved in between: take its file, merge, try again
    }
  }
  setConfig({ lastAt: started });
  return { ok: true, pulled, pushed };
}

// One round at a time; a request while one runs waits and runs once after.
// opts.noAfter: the caller sends the sheet and asks for Claude's updates itself (Settings → Sync now).
let running = null, again = false;
export function syncNow(opts = {}) {
  if (running) { again = true; return running; }
  running = (async () => {
    busy = true; tell();
    let r;
    try { r = await roundOnce(); }
    catch (e) { r = { ok: false, text: errorText(e), code: e && e.code }; }
    busy = false;
    if (r.ok) {
      setConfig({ error: '', note: '', needPassword: false });
      if (!opts.noAfter) import('./sync.js').then(m => m.afterDeviceRound(r)).catch(e => console.error(e));
    }
    else if (r.code === 'password') setConfig({ error: r.text, needPassword: true });
    else if (r.text) setConfig({ error: r.text });
    else tell();
    return r;
  })().finally(() => {
    running = null;
    if (again) { again = false; syncNow(); }
  });
  return running;
}

// Switch on after the password is set. `first` = this device joins: start counting from nothing.
export function switchOn() { setConfig({ on: true, lastRev: 0, lastAt: null, dirty: true, note: '', error: '' }); return syncNow(); }
export function switchOff() { setConfig({ on: false, error: '', note: '' }); }
export async function forgetPassword() { await dropLock(); setConfig({ needPassword: getConfig().on }); }

// ---------- when it runs on its own ----------
let started = false, timer = 0;
export function start({ notify = null } = {}) {
  if (started) return;
  started = true;
  let shown = getConfig().error;
  onStatus((s) => {
    if (s.busy) return;
    if (s.error && s.error !== shown && s.error !== MESSAGES.offline && s.error !== MESSAGES.busy && notify) notify('Devices: ' + s.error);
    shown = s.error;
  });
  const on = () => getConfig().on && connected();
  if (on()) setTimeout(() => syncNow(), 2000); // when the app opens
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !on()) return;
    const last = getConfig().lastAt;
    if (!last || Date.now() - new Date(last).getTime() > BACK_TO_FRONT_MS) syncNow();
  });
  // While the app stays open (a computer), look for the other device's changes now and then (one small question).
  setInterval(() => { if (on() && document.visibilityState === 'visible') syncNow(); }, CHECK_EVERY_MS);
  window.addEventListener('online', () => { if (on()) syncNow(); });
  store.subscribe((ch) => {
    if (!ch || ch.store === 'prefs' || applying || ch.from === 'devsync') return;
    if (!getConfig().on) return;
    if (!getConfig().dirty) setConfig({ dirty: true });
    clearTimeout(timer);
    timer = setTimeout(() => { if (on()) syncNow(); }, AFTER_CHANGE_MS);
  });
}
