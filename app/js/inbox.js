// Claude's updates (S8b, small form): Claude puts a text file with a ZUGDESK block into the Drive folder
// "ZugDesk inbox". On Sync the app asks the script (version 3) for new files and keeps them on this device.
// They are then added by themselves (pages/claude-import.js autoAdd). With "Ask me first", or when something is not
// certain, Home shows "Claude sent 2 updates" and a tap opens the preview; nothing changes before "Add all".
// Single Mode only (the same as the sheet). The script lets only the first device that asks take a file,
// so the same update never shows on two devices. A kept file is confirmed on the next call and moves to "Done".
import * as store from './store.js';
import { call, SyncError } from './sync-sheets.js';
import { isShadchan } from './mode.js';
import { deviceId } from './sync.js';

export const INBOX_VERSION = 3;
export const AVAILABLE = !isShadchan;
const KEY = 'zugdesk.inbox.single';
const KEEP_SEEN = 500;

const DEFAULTS = { items: [], taken: [], seen: [], ask: false, scriptOld: false, lastAt: null };
function get() {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return { ...DEFAULTS }; }
}
function set(patch) {
  const next = { ...get(), ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch {}
  tell();
  return next;
}
export function forget() { try { localStorage.removeItem(KEY); } catch {} tell(); }

const listeners = new Set();
export function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function tell() { for (const fn of listeners) { try { fn(); } catch (e) { console.error(e); } } }

export const pending = () => get().items.filter(x => !x.unreadable);
// Settings → Claude's updates: add by itself (default, owner request) or ask first.
export const askFirst = () => !!get().ask;
export function setAskFirst(ask) { set({ ask: !!ask }); }
// Remember something about one waiting update: `started` (an add began) or `why` (it waits for the owner).
export function mark(id, patch) { set({ items: get().items.map(x => (x.id === id ? { ...x, ...patch } : x)) }); }
export const scriptOld = () => !!get().scriptOld;

// After Add all or Throw away: these updates are finished on this device.
export function finish(ids) {
  const gone = new Set(ids);
  set({ items: get().items.filter(x => !gone.has(x.id)) });
}

function sheetSettings() {
  try { return JSON.parse(localStorage.getItem(store.SYNC_KEY) || '{}'); } catch { return {}; }
}

// One question to the script. Returns { ok, got } or { ok:false, old } / { ok:false, text }.
let running = null;
export function check() {
  if (running) return running;
  running = (async () => {
    if (!AVAILABLE) return { ok: false };
    const s = sheetSettings();
    if (!s.address || !s.key) return { ok: false };
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return { ok: false };
    const cur = get();
    let r;
    try { r = await call(s.address, s.key, 'inbox', { device: deviceId(), taken: cur.taken }); }
    catch (e) {
      // An old script does not know the action: Settings says "Update the script".
      if (e instanceof SyncError && e.code === 'script' && /unknown action/.test(e.message)) { set({ scriptOld: true }); return { ok: false, old: true }; }
      return { ok: false, text: e && e.message };
    }
    const now = get(); // re-read: Add all may have run meanwhile
    const moved = new Set(r.moved || []);
    const seen = new Set(now.seen);
    const items = [...now.items];
    const got = [];
    for (const f of r.files || []) {
      if (!f || !f.id) continue;
      if (seen.has(f.id) || items.some(x => x.id === f.id)) continue; // kept already (an answer got lost before)
      const it = { id: f.id, name: String(f.name || ''), at: f.at || store.now(), text: String(f.text || ''), unreadable: !!f.unreadable || !String(f.text || '').trim() };
      items.push(it); got.push(it);
    }
    for (const f of r.files || []) if (f && f.id) seen.add(f.id);
    const taken = [...new Set([...now.taken.filter(id => !moved.has(id)), ...(r.files || []).map(f => f && f.id).filter(Boolean)])];
    set({ items, taken, seen: [...seen].slice(-KEEP_SEEN), scriptOld: false, lastAt: store.now() });
    return { ok: true, got: got.length };
  })().finally(() => { running = null; });
  return running;
}

// Takes out the files that could not be read (not a text file) and says how many there were.
export function dropUnreadable() {
  const bad = get().items.filter(x => x.unreadable);
  if (bad.length) finish(bad.map(x => x.id));
  return bad.length;
}

// All waiting updates as one ZUGDESK block, so the usual preview shows them together.
// A file without a block becomes a note, word for word.
export function combined(items, current = 1) {
  const parts = [];
  let version = 0;
  for (const it of items) {
    const lines = String(it.text).split(/\r?\n/);
    const start = lines.findIndex(l => /\bZUGDESK\s*\d+\b/i.test(l));
    if (start < 0) {
      parts.push('[Note]', 'Text: ' + (it.name || 'From Claude'), ...lines.filter(l => !/^\s*(```|~~~)/.test(l)));
      continue;
    }
    const v = Number((lines[start].match(/\bZUGDESK\s*(\d+)\b/i) || [])[1] || 0);
    version = version ? Math.min(version, v) : v;
    for (const l of lines.slice(start + 1)) {
      if (/^\s*(```|~~~)/.test(l) || /^\s*END\.?\s*$/i.test(l)) break;
      parts.push(l);
    }
    parts.push('');
  }
  return `ZUGDESK ${version || current}\n${parts.join('\n')}\nEND`;
}
