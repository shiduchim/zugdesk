// Online copy (S8a): turns records into readable sheet rows, and talks to the Apps Script web app.
// One way only: phone → sheet. Nothing is ever read back into records, so every cell is plain text
// for people and Claude to read (spec/shadchan/build-notes.md section 12).

// Fixed column list per tab: `id` first, the record's fields, `updatedAt` (exactly as stored), then `other`.
// A …Name / …Names column is filled from the linked records, so Claude sees who an id is.
export const COLUMNS = {
  people: ['id', 'kind', 'name', 'age', 'city', 'occupation', 'languages', 'about', 'looking', 'maxAge', 'contactCards',
    'sender', 'senderContactId', 'know', 'yearsKnown', 'howKnow', 'answers', 'religiousOther', 'contactIds', 'contactNames', 'createdAt', 'updatedAt', 'other'],
  contacts: ['id', 'title', 'firstName', 'lastName', 'name', 'phone', 'email', 'city', 'country', 'roles', 'status', 'preferredContact', 'about',
    'ages', 'communities', 'background', 'familiarity', 'yearsKnown', 'howKnow', 'languages', 'lastContactAt', 'source', 'pinned',
    'folderId', 'folderName', 'createdAt', 'updatedAt', 'other'],
  offers: ['id', 'personId', 'personName', 'contactId', 'contactName', 'status', 'createdAt', 'updatedAt', 'other'],
  tries: ['id', 'offerId', 'personId', 'personName', 'n', 'myAnswer', 'theirAnswer', 'refsChecked', 'phase', 'endedBy', 'endedReason',
    'endedAt', 'startedAt', 'createdAt', 'updatedAt', 'other'],
  dateEvents: ['id', 'tryId', 'offerId', 'n', 'when', 'where', 'status', 'feedback', 'at', 'createdAt', 'updatedAt', 'other'],
  stageEvents: ['id', 'tryId', 'offerId', 'kind', 'text', 'source', 'eventAt', 'at', 'createdAt', 'updatedAt', 'other'],
  notes: ['id', 'title', 'color', 'pinned', 'contactIds', 'contactNames', 'personIds', 'personNames', 'me', 'createdAt', 'updatedAt', 'other'],
  events: ['id', 'noteId', 'type', 'text', 'at', 'contactIds', 'contactNames', 'personIds', 'personNames', 'createdAt', 'updatedAt', 'other'],
  followUps: ['id', 'kind', 'text', 'dueAt', 'done', 'doneAt', 'noteId', 'contactId', 'contactName', 'personId', 'personName', 'createdAt', 'updatedAt', 'other'],
  sources: ['id', 'personId', 'personName', 'sender', 'senderContactId', 'receivedAt', 'kind', 'text', 'createdAt', 'updatedAt', 'other'],
  interests: ['id', 'personId', 'personName', 'side', 'value', 'reason', 'reportedBy', 'reportedByContactId', 'at', 'createdAt', 'updatedAt', 'other'],
  folders: ['id', 'name', 'createdAt', 'updatedAt', 'other'],
};
export const TABS = Object.keys(COLUMNS);

// Never written, not even in `other`.
const HIDDEN = new Set(['demo', 'deletedAt', 'deletedBatch', 'unlinked', 'unlinkedIn']);
export const MAX_CELL = 45000;
const CUT = '… (cut; the full text is in the app)';
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z$/;
const p2 = (n) => String(n).padStart(2, '0');

// An ISO time (UTC) as the phone's own "YYYY-MM-DD HH:MM". `dueAt` and a date's `when` are not ISO and stay as they are.
function localTime(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return iso;
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
}

export function text(v, key = '') {
  if (v == null) return '';
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  if (typeof v === 'number') return String(v);
  if (typeof v === 'string') return ISO.test(v) ? localTime(v) : v;
  if (Array.isArray(v)) {
    if (key === 'contactCards') return v.map(c => c && typeof c === 'object'
      ? `${c.role || 'contact'}: ${[c.name, c.number, c.email].filter(Boolean).join(' ')}`.trim() : text(c)).join('; ');
    return v.map(x => (x && typeof x === 'object') ? objText(x) : text(x)).filter(s => s !== '').join(', ');
  }
  if (typeof v === 'object') return objText(v);
  return String(v);
}
// answers → "pStatus: Never been married; pTraits: Kind, Quiet"
function objText(o) {
  return Object.entries(o).filter(([, x]) => x != null && x !== '' && !(Array.isArray(x) && !x.length))
    .map(([k, x]) => `${k}: ${text(x, k)}`).join('; ');
}
const cut = (s) => s.length > MAX_CELL ? s.slice(0, MAX_CELL - CUT.length) + CUT : s;

// names = { contact: Map(id → name), person: Map, folder: Map }
export function toRow(tab, rec, names) {
  const cols = COLUMNS[tab];
  const nameOf = (map, id) => (id && map.get(id)) || '';
  const many = (map, ids) => (Array.isArray(ids) ? ids : []).map(id => nameOf(map, id) || '?').join(', ');
  const virtual = {
    contactNames: () => many(names.contact, rec.contactIds),
    personNames: () => many(names.person, rec.personIds),
    contactName: () => nameOf(names.contact, rec.contactId),
    personName: () => rec.personName || nameOf(names.person, rec.personId),
    folderName: () => nameOf(names.folder, rec.folderId),
  };
  const known = new Set(cols);
  return cols.map(col => {
    if (col === 'updatedAt') return rec.updatedAt == null ? '' : String(rec.updatedAt); // compared as text, never as a time
    if (col === 'other') return cut(Object.keys(rec).filter(k => !known.has(k) && !HIDDEN.has(k))
      .map(k => [k, text(rec[k], k)]).filter(([, s]) => s !== '').map(([k, s]) => `${k}: ${s}`).join('; '));
    if (col in virtual) return cut(virtual[col]());
    return cut(text(rec[col], col));
  });
}

// ---------- calls to the web app ----------
export class SyncError extends Error {
  constructor(code, detail = '') { super(detail || code); this.code = code; }
}
export const TIMEOUT_MS = 60000;

// Plain text body and no other headers: no browser pre-check (the script cannot answer one).
// The key travels in the body only, never in the address.
export async function call(address, key, action, extra = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  let raw;
  try {
    const res = await fetch(address, {
      method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ key, action, ...extra }), redirect: 'follow', credentials: 'omit', signal: ctl.signal,
    });
    raw = await res.text();
  } catch (e) {
    throw new SyncError(e && e.name === 'AbortError' ? 'timeout' : 'unreachable');
  } finally { clearTimeout(timer); }
  let out;
  try { out = JSON.parse(raw); } catch { throw new SyncError('unreachable', 'not json'); }
  if (!out || typeof out !== 'object') throw new SyncError('unreachable', 'not json');
  if (!out.ok) throw Object.assign(new SyncError(out.error === 'key' ? 'key' : out.error === 'busy' ? 'busy' : out.error === 'moved' ? 'moved' : 'script', String(out.error || '')), { version: out.version, rev: out.rev });
  return out;
}

// Rows in parts: at most 1000 rows and about 2 MB per call.
export function chunks(rows, maxRows = 1000, maxChars = 2000000) {
  const out = []; let cur = [], size = 0;
  for (const r of rows) {
    const n = r.reduce((s, c) => s + c.length + 4, 0);
    if (cur.length && (cur.length >= maxRows || size + n > maxChars)) { out.push(cur); cur = []; size = 0; }
    cur.push(r); size += n;
  }
  if (cur.length) out.push(cur);
  return out;
}
