// Settings → "Online (my Google)": ONE section for everything that uses the owner's own Google account.
// One switch (devices kept the same, S9a), one status line, one Sync now. Inside: "Also send a copy for Claude"
// (the sheet, S8a, Single Mode), Claude's updates (S8b, Single Mode), daily copies (S9b), connection details.
// The engines stay separate: js/devsync.js, js/sync.js, js/inbox.js.
import * as store from '../js/store.js';
import { h, toast, confirmDialog } from '../js/ui.js';
import { isShadchan } from '../js/mode.js';
import { devicesParts, cleanup as cleanupDevices } from './settings-devices.js';

let stops = [];
let keepOpen = null; // remembers whether the section was opened, across Settings redraws
export function cleanup() { stops.forEach(f => f && f()); stops = []; cleanupDevices(); }

async function copyText(text, okMsg) {
  try { await navigator.clipboard.writeText(text); toast(okMsg, 5000); return true; }
  catch {
    const ta = h('textarea', { class: 'clip-helper', readonly: true }, text);
    document.body.append(ta); ta.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch {}
    ta.remove();
    toast(ok ? okMsg : 'This browser blocked copying. Try again, or use a computer for this step.', 5000);
    return ok;
  }
}

const STEPS = [
  'On a computer (easier) open sheets.google.com with your own Google account and make a new, empty sheet. Name it “ZugDesk”.',
  'In the sheet: Extensions → Apps Script. Delete the text that is there.',
  'In this app open “Connection” below and tap “Copy the script”. Paste it into Apps Script (it has your own key inside). Tap the save icon.',
  'Tap Deploy → New deployment → the gear → Web app. Execute as: Me. Who has access: Anyone (not “Anyone with a Google account”). Tap Deploy.',
  'Google asks for permission: Authorize access → choose your account → “Google hasn’t verified this app” → Advanced → Go to … (unsafe) → Allow. It is your own script; it asks to use this sheet and to keep a few files in your Drive.',
  'Copy the Web app address (it ends in /exec), paste it into “Connection” → Web app address, and tap “Test connection”.',
  'Switch on “Online with my Google” and choose a sync password. Write it down: it cannot be recovered.',
  'Other device: here tap “Add another device” → Copy the code and send it to yourself. There: Settings → Online (my Google) → “Join with a code” → paste it → the same password. After that it runs by itself.',
];
const UPDATE_STEPS = 'When the app says the script is old: tap “Copy the script”, paste it over the old text in Apps Script, save, then Deploy → Manage deployments → the pencil → Version: New version → Deploy. If Google asks for permission again, allow it (as in step 5). The address stays the same. (Do not choose “New deployment”: that makes a new address.)';

const at = (iso) => iso ? `${store.formatDate(iso)}, ${new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : '';

export async function onlineSection(fold, toggle) {
  const sync = await import('../js/sync.js');
  const IB = isShadchan ? null : await import('../js/inbox.js');
  const statusLine = h('p', { class: 'note', 'data-id': 'settings.online-status', role: 'status' });
  const errorLine = h('p', { class: 'note online-error', 'data-id': 'settings.online-error' });
  const question = h('div', { class: 'online-question', 'data-id': 'settings.online-question' });
  const inboxLine = h('p', { class: 'note', 'data-id': 'settings.online-inbox' });

  const parts = await devicesParts(toggle, { onRound: (r, first) => report(r, first) });
  const ds = parts.ds;

  // ---------- connection: address, script, key ----------
  const c = sync.getConfig();
  const address = h('input', { class: 'input', type: 'url', inputmode: 'url', autocomplete: 'off', spellcheck: 'false', dir: 'ltr',
    placeholder: 'https://script.google.com/macros/s/…/exec', value: c.address || '', 'data-id': 'settings.online-address',
    onChange: (e) => saveAddress(e.target.value), onBlur: (e) => saveAddress(e.target.value) });
  function saveAddress(v) {
    const a = sync.cleanAddress(v);
    if (a === sync.getConfig().address) return;
    sync.setConfig({ address: a, error: a && !sync.addressLooksRight(a) ? 'This does not look like a web app address. It starts with https://script.google.com/macros/s/ and ends with /exec.' : '' });
  }

  // ---------- the sheet copy for Claude (Single Mode) ----------
  const claudeCopy = isShadchan ? null : toggle('settings.online-claude-copy', 'Also send a copy for Claude to read', 'Your sheet, and the file “ZugDesk for Claude” in Drive. The demo, Recently deleted and My Profile are not sent.', c.on, (v) => {
    saveAddress(address.value);
    sync.setConfig({ on: v, note: '', question: null, ...(v ? {} : { error: '' }) });
    if (v) sheetRound().then(r => r && r.ok && toast(r.sent || r.removed ? `Sheet: ${r.sent} sent${r.removed ? `, ${r.removed} taken out` : ''}` : 'Sheet: already up to date'));
    else toast('Copy for Claude off');
  });

  // The sheet's questions (far fewer records; another device without "Keep my devices the same").
  async function sheetRound(opts = {}) {
    const r = await sync.syncNow({ ...opts, manual: true, noInbox: true });
    if (r.question) {
      const big = r.question.kind === 'big';
      const yes = await confirmDialog({ title: big ? 'Make the sheet match?' : 'Another device?', text: r.question.text,
        ok: big ? 'Make it match' : 'Send from this device', dataId: 'settings.online-question-dialog' });
      if (yes) return sheetRound({ ...opts, allowOther: true, allowBig: big || opts.allowBig });
      return null;
    }
    if (!r.ok && r.text) toast(r.text, 5000);
    return r;
  }

  // ---------- one Sync now ----------
  async function syncAll() {
    saveAddress(address.value);
    const devOn = ds.getConfig().on, sheetOn = !isShadchan && sync.getConfig().on;
    if (!devOn && !sheetOn) { toast('Switch on “Online with my Google” first'); return; }
    const said = [];
    if (devOn) {
      const r = await ds.syncNow({ noAfter: true });
      if (!r.ok) { if (r.text) toast(r.text, 6000); return; }
      const got = r.pulled ? r.pulled.total : 0;
      said.push(got ? `In step: ${got} records came in` : 'In step');
    }
    if (sheetOn) {
      const r = await sheetRound();
      if (!r || !r.ok) return;
      said.push(r.sent || r.removed ? `sheet: ${r.sent} sent${r.removed ? `, ${r.removed} taken out` : ''}` : 'sheet up to date');
    }
    if (IB) {
      const r = await sync.checkInbox();
      if (r && r.got) said.push(`Claude sent ${r.got} update${r.got === 1 ? '' : 's'} (see Home)`);
    }
    toast(said.join(' · ') + '.', 5000);
  }
  function report(r, first) {
    if (r && r.ok) {
      const got = r.pulled ? r.pulled.total : 0;
      toast(first ? (got ? `Joined: ${got} records came in from your other device.` : 'On. Your records are in your Drive, locked.') : got ? `In step: ${got} records came in.` : 'In step.', 5000);
    } else if (r && r.text) toast(r.text, 6000);
  }

  // ---------- one status line ----------
  function paint() {
    const d = ds.status(), s = sync.status();
    const sheetOn = !isShadchan && s.on;
    const busy = d.busy || s.busy;
    let text;
    if (busy) text = s.busy && s.progress ? s.progress : 'Syncing…';
    else if (!d.on && !sheetOn) text = ds.connected() ? 'Off. Nothing leaves this device.' : 'Off. Not connected yet: see “How to set it up (once)”.';
    else {
      const bits = [];
      if (d.on) bits.push(d.lastAt ? `Devices in step ${at(d.lastAt)}` : 'Devices: not in step yet');
      if (sheetOn) bits.push(s.lastAt ? `Copy for Claude sent ${at(s.lastAt)}` : 'Copy for Claude: not sent yet');
      text = 'On. ' + bits.join(' · ') + '.';
    }
    statusLine.textContent = text;
    const err = d.note || d.error || (sheetOn || s.note ? (s.note || s.error) : '') || '';
    errorLine.textContent = err;
    errorLine.hidden = !err;
    question.replaceChildren();
    question.hidden = !s.question || s.busy || isShadchan;
    if (s.question && !s.busy && !isShadchan) {
      const big = s.question.kind === 'big';
      question.append(h('p', { class: 'note' }, s.question.text), h('div', { class: 'btn-row' },
        h('button', { class: 'btn', type: 'button', 'data-id': 'settings.online-question-yes', onClick: () => sheetRound({ allowOther: true, allowBig: big }) }, big ? 'Make it match' : 'Send from this device'),
        h('button', { class: 'btn', type: 'button', 'data-id': 'settings.online-question-no', onClick: () => sync.setConfig({ question: null, on: false, note: 'Copy for Claude switched off. Nothing was sent.' }) }, 'No, switch it off')));
    }
    if (IB) {
      const n = IB.pending().length;
      inboxLine.textContent = IB.scriptOld()
        ? 'Claude’s updates: the script in your sheet is old. Update it (Connection → steps) to get them.'
        : `Claude’s updates: Claude puts them in the Drive folder “ZugDesk inbox”; Sync brings them to Home, and nothing is added before you tap Add all.${n ? ` Waiting now: ${n}.` : ''}`;
      inboxLine.classList.toggle('online-error', IB.scriptOld());
    }
  }
  cleanup();
  stops.push(ds.onStatus(paint), sync.onStatus(paint), IB ? IB.onChange(paint) : null);
  paint();

  const connected = ds.connected();
  const node = fold('Online (my Google)', 'settings.online',
    h('p', { class: 'note' }, 'Uses your own Google account. Your phone and your computer keep the same records by themselves (after a change, when the app opens and every few minutes). The last 14 days are kept as daily copies in your Drive.'
      + (isShadchan ? '' : ' It can also send a copy for Claude to read, and bring in Claude’s updates.')),
    isShadchan ? h('p', { class: 'note', 'data-id': 'settings.online-shadchan' }, 'Shadchan Mode: your devices are kept the same here too (both modes are in the one locked file). The copy for Claude and Claude’s updates work in Single Mode only, for now.') : null,
    parts.sw,
    claudeCopy,
    h('div', { class: 'btn-row' },
      h('button', { class: 'btn', type: 'button', 'data-id': 'settings.online-sync', onClick: syncAll }, 'Sync now'),
      parts.addBtn, parts.joinBtn),
    statusLine, errorLine, question, parts.pwBtn, parts.clashBox,
    IB ? inboxLine : null,
    h('p', { class: 'note', 'data-id': 'settings.online-privacy' }, 'Privacy: the device file is locked with your sync password before it leaves the device. The sheet and “ZugDesk for Claude” are not locked: they hold other people’s details, so never share them or turn on “Anyone with the link”.'),
    h('details', { class: 'claude-text', 'data-id': 'settings.online-steps', open: !connected || null },
      h('summary', {}, 'How to set it up (once)'),
      h('ol', { class: 'online-steps' }, STEPS.map(s => h('li', {}, s)))),
    h('details', { class: 'claude-text', 'data-id': 'settings.online-connection', open: (!connected && !!c.address) || null },
      h('summary', {}, 'Connection: address, script, key'),
      h('label', { class: 'field', 'data-id': 'settings.online-address-field' }, h('span', { class: 'note' }, 'Web app address'), address),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn', type: 'button', 'data-id': 'settings.online-copy-script', onClick: async () => {
          try { await copyText(await sync.scriptText(), 'Script copied, with your key inside. Paste it into Apps Script.'); }
          catch { toast('Could not load the script. Try again when online.', 4000); }
        } }, 'Copy the script'),
        h('button', { class: 'btn', type: 'button', 'data-id': 'settings.online-test', onClick: async () => {
          saveAddress(address.value);
          const r = await sync.testConnection();
          if (r.ok) sync.setConfig({ error: '' });
          toast(r.text, 5000);
        } }, 'Test connection')),
      h('p', { class: 'note' }, UPDATE_STEPS),
      h('p', { class: 'note' }, 'New key: makes a new secret key. Then copy the script again, paste it in and deploy a new version, and join your other devices again with a new code.'),
      h('button', { class: 'btn', type: 'button', 'data-id': 'settings.online-new-key', onClick: async () => {
        if (await confirmDialog({ title: 'Make a new key?', text: 'The old key stops working. Afterwards: Copy the script, paste it into Apps Script and deploy a new version. Then join your other devices again with a new code.', ok: 'New key', dataId: 'settings.online-new-key-dialog' })) {
          sync.newKey(); toast('New key made. Now copy the script again.', 5000);
        }
      } }, 'New key'),
      h('p', { class: 'note' }, 'To cut the link completely: in Apps Script, Deploy → Manage deployments → Archive. Switching off here stops this device.')),
    h('details', { class: 'claude-text', 'data-id': 'settings.online-daily' },
      h('summary', {}, 'Something went wrong? Daily copies'),
      h('p', { class: 'note' }, 'Your Drive keeps one copy a day for the last 14 days: folder “ZugDesk” → “Daily copies” (needs the script from version 3). To use one: download it on this device, then Settings → Backup → Import backup → choose the file → type your sync password → Merge. Anything that was lost comes back; what was changed after that day stays as it is.')),
    parts.more);
  if (keepOpen ?? (ds.getConfig().on || c.on)) node.open = true;
  node.addEventListener('toggle', () => { keepOpen = node.open; });
  return node;
}
