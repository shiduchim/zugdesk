// ZugDesk online copy: the bridge between the ZugDesk app and this Google Sheet.
// Paste this whole text into Extensions → Apps Script (replace what is there), then
// Deploy → New deployment → Web app → Execute as: Me · Who has access: Anyone.
// Copy it from the app (Settings → Online copy → Copy the script): that copy has your own key below.
//
// What it does: the app sends its records (phone → sheet, one way). The script writes them into
// one tab per kind of record, and keeps a read-only text file "ZugDesk for Claude" in a Drive
// folder "ZugDesk" up to date for Claude to read. There is no action that sends records out.

const VERSION = 1;
const KEY = 'PASTE_KEY_HERE';
const FOR_CLAUDE_TAB = 'For Claude';
const DRIVE_FOLDER = 'ZugDesk';
const DRIVE_FILE = 'ZugDesk for Claude';

const TAB_HELP = {
  people: 'Suggested people (ideas). contactIds = the shadchanim / contacts linked to them.',
  contacts: 'Shadchanim, references, friends and family.',
  offers: 'Formal offers: one row per person offered (a shidduch).',
  tries: 'Each try of an offer (1st try, 2nd try …) with my answer and theirs.',
  dateEvents: 'Dates of a try: when, where, status, feedback.',
  stageEvents: 'History lines of a shidduch.',
  notes: 'Home notes (the text is in events with the same noteId).',
  events: 'Conversation history and note entries.',
  followUps: 'To do items and things I am waiting for.',
  sources: 'Original texts as received (word for word).',
  interests: 'My interest and their interest in a suggested person, over time.',
  folders: 'Contact folders.',
};

function doPost(e) {
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (KEY === 'PASTE_' + 'KEY_HERE' || body.key !== KEY) return answer({ ok: false, error: 'key', version: VERSION });
    const lock = LockService.getScriptLock();
    if (!lock.tryLock(20000)) return answer({ ok: false, error: 'busy', version: VERSION });
    try {
      if (body.action === 'ping') return answer({ ok: true, version: VERSION, sheet: SpreadsheetApp.getActive().getName() });
      if (body.action === 'state') return answer(state(body));
      if (body.action === 'write') return answer(write(body));
      if (body.action === 'publish') return answer(publish(body));
      return answer({ ok: false, error: 'unknown action', version: VERSION });
    } finally { lock.releaseLock(); }
  } catch (err) {
    return answer({ ok: false, error: String(err && err.message || err), version: VERSION });
  }
}

function doGet() { return answer({ ok: false, error: 'Use POST', version: VERSION }); }

function answer(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function tabOf(name) {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    if (name !== FOR_CLAUDE_TAB) sh.protect().setDescription('ZugDesk copy').setWarningOnly(true);
  }
  return sh;
}

function readTab(sh) {
  const last = sh.getLastRow(), cols = sh.getLastColumn();
  if (last < 1 || cols < 1) return [];
  return sh.getRange(1, 1, last, cols).getDisplayValues();
}

// For each tab: its header row and [id, updatedAt] of every row. Makes missing tabs.
function state(body) {
  const tabs = {};
  for (const name of body.tabs || []) {
    const values = readTab(tabOf(name));
    const header = values[0] || [];
    const iId = header.indexOf('id'), iUp = header.indexOf('updatedAt');
    tabs[name] = {
      header: header,
      ids: iId < 0 ? [] : values.slice(1).filter(r => r[iId]).map(r => [r[iId], iUp < 0 ? '' : r[iUp]]),
    };
  }
  forClaudeTab();
  const props = PropertiesService.getScriptProperties();
  return { ok: true, version: VERSION, tabs: tabs, lastDevice: props.getProperty('lastDevice') || '' };
}

// A value starting with = or a plus sign would turn into a formula: keep it as text.
function safe(v) {
  const s = v == null ? '' : String(v);
  return /^[=+]/.test(s) ? "'" + s : s;
}

// Changes rows by id in memory, then writes the whole tab back with ONE setValues.
function write(body) {
  const sh = tabOf(body.tab);
  const header = body.header || [];
  const iId = header.indexOf('id');
  if (iId < 0) return { ok: false, error: 'no id column', version: VERSION };
  const now = body.replace ? [] : readTab(sh);
  const old = now.slice(1);
  const oldHeader = now[0] || header;
  const oId = oldHeader.indexOf('id');
  const rows = [], at = {};
  for (const r of old) {
    if (oId < 0 || !r[oId]) continue;
    const byName = {}; oldHeader.forEach((h, i) => { byName[h] = r[i]; });
    at[r[oId]] = rows.length; rows.push(header.map(h => byName[h] == null ? '' : byName[h]));
  }
  for (const r of body.rows || []) {
    const id = r[iId];
    if (!id) continue;
    if (id in at) rows[at[id]] = r; else { at[id] = rows.length; rows.push(r); }
  }
  const gone = {}; for (const id of body.removeIds || []) gone[id] = true;
  const kept = rows.filter(r => !gone[r[iId]]);
  const all = [header].concat(kept).map(r => header.map((_, i) => safe(r[i])));
  const lastRow = sh.getLastRow(), lastCol = sh.getLastColumn();
  const range = sh.getRange(1, 1, all.length, header.length);
  range.setNumberFormat('@');
  range.setValues(all);
  if (lastRow > all.length) sh.getRange(all.length + 1, 1, lastRow - all.length, Math.max(lastCol, 1)).clearContent();
  if (lastCol > header.length) sh.getRange(1, header.length + 1, Math.max(lastRow, all.length), lastCol - header.length).clearContent();
  sh.setFrozenRows(1);
  if (body.device) PropertiesService.getScriptProperties().setProperty('lastDevice', String(body.device));
  return { ok: true, version: VERSION, rows: kept.length };
}

function forClaudeTab() {
  const sh = tabOf(FOR_CLAUDE_TAB);
  const lines = [
    ['ZugDesk online copy'],
    ['The other tabs are a COPY of the ZugDesk app on my phone. Changes typed here are not picked up and can be overwritten at the next Sync.'],
    ['Until the app can take updates from here: answer with a ZUGDESK block as in my instructions, and I paste it into the app.'],
    ['Each row is one record; id is its id; updatedAt is the time the app last changed it. Lists are joined with ", ".'],
    [''],
  ].concat(Object.keys(TAB_HELP).map(k => [k + ': ' + TAB_HELP[k]]));
  sh.getRange(1, 1, lines.length, 1).setValues(lines);
}

// Rebuilds the read-only file "ZugDesk for Claude" (Drive folder "ZugDesk"): every tab as CSV in one text file.
function publish(body) {
  const parts = [
    'ZugDesk for Claude (read only). A copy of the ZugDesk app, made ' + new Date().toISOString() + '.',
    'Changes made here are not picked up. Answer with a ZUGDESK block as in my instructions.',
    '',
  ];
  for (const name of body.tabs || Object.keys(TAB_HELP)) {
    const sh = SpreadsheetApp.getActive().getSheetByName(name);
    if (!sh) continue;
    parts.push('=== ' + name + ' === ' + (TAB_HELP[name] || ''));
    parts.push(readTab(sh).map(r => r.map(csv).join(',')).join('\n'));
    parts.push('');
  }
  const text = parts.join('\n');
  const props = PropertiesService.getScriptProperties();
  let file = null;
  const id = props.getProperty('claudeFileId');
  if (id) { try { file = DriveApp.getFileById(id); if (file.isTrashed()) file = null; } catch (err) { file = null; } }
  if (file) file.setContent(text);
  else {
    const folders = DriveApp.getFoldersByName(DRIVE_FOLDER);
    const folder = folders.hasNext() ? folders.next() : DriveApp.createFolder(DRIVE_FOLDER);
    file = folder.createFile(DRIVE_FILE, text, MimeType.PLAIN_TEXT);
    props.setProperty('claudeFileId', file.getId());
  }
  return { ok: true, version: VERSION, file: file.getName() };
}

function csv(v) {
  const s = String(v == null ? '' : v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
