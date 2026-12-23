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
    toast(ok ? okMsg : 'Copying was blocked. Try again, or use a computer.', 5000);
    return ok;
  }
}

const STEPS = [
  'On a computer, open sheets.google.com with your own Google account. Make a new sheet named “ZugDesk”.',
  'In the sheet: Extensions → Apps Script. Delete the text there.',
  'Here: “Connection” below → “Copy the script”. Paste it into Apps Script and save.',
  'Deploy → New deployment → gear → Web app. Execute as: Me. Who has access: Anyone (not “Anyone with a Google account”). Deploy.',
  'Google asks permission: Authorize access → your account → “Google hasn’t verified this app” → Advanced → Go to … (unsafe) → Allow. It is your own script, so this is fine.',
  'Copy the Web app address (ends in /exec). Paste it in “Connection” and tap “Test connection”.',
  'Switch on “Online with my Google” and choose a sync password. Write it down: it cannot be recovered.',
  'Other device: here, “Add another device” → Copy the code → send it to yourself. There: Settings → Online (my Google) → “Join with a code” → paste → same password.',
];
const UPDATE_STEPS = 'If the app says the script is old: “Copy the script”, paste it over the old one in Apps Script, save. Then Deploy → Manage deployments → pencil → Version: New version → Deploy. Allow if Google asks. Do not choose “New deployment”: that changes the address.';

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
    sync.setConfig({ address: a, error: a && !sync.addressLooksRight(a) ? 'Not a web app address. It starts with https://script.google.com/macros/s/ and ends with /exec.' : '' });
  }

  // ---------- the sheet copy for Claude (Single Mode) ----------
  const claudeCopy = isShadchan ? null : toggle('settings.online-claude-copy', 'Copy for Claude', 'Goes to your sheet and “ZugDesk for Claude” in Drive. Not sent: demo, deleted, My Profile.', c.on, (v) => {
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
      said.push(got ? `Up to date: ${got} records came in` : 'Up to date');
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
      toast(first ? (got ? `Joined: ${got} records came in from your other device.` : 'On. Your records are in your Drive, locked.') : got ? `Up to date: ${got} records came in.` : 'Up to date.', 5000);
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
      if (d.on) bits.push(d.lastAt ? `Devices up to date ${at(d.lastAt)}` : 'Devices: not synced yet');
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
    // Join is for a device that is not on yet; Add another device is for one that is (.btn's display beats hidden).
    parts.joinBtn.style.display = d.on ? 'none' : '';
    parts.addBtn.style.display = d.on ? '' : 'none';
    if (IB) {
      const n = IB.pending().length;
      inboxLine.textContent = IB.scriptOld()
        ? 'Claude’s updates: the script in your sheet is old. Update it (Connection → steps) to get them.'
        : `Claude’s updates: Sync brings them from the Drive folder “ZugDesk inbox”. ${IB.askFirst() ? 'Home then asks you to check them.' : 'They are added by themselves; anything not certain waits on Home.'}${n ? ` Waiting now: ${n}.` : ''}`;
      inboxLine.classList.toggle('online-error', IB.scriptOld());
    }
  }
  cleanup();
  stops.push(ds.onStatus(paint), sync.onStatus(paint), IB ? IB.onChange(paint) : null);
  paint();

  const askSw = IB ? h('label', { class: 'toggle', 'data-id': 'settings.online-inbox-ask' }, h('span', { class: 'toggle-text' }, 'Ask me before adding Claude’s updates'),
    h('input', { type: 'checkbox', role: 'switch', checked: IB.askFirst() || null, onChange: (e) => IB.setAskFirst(e.target.checked) })) : null;
  const connected = ds.connected();
  const node = fold('Online (my Google)', 'settings.online',
    h('p', { class: 'note' }, 'Uses your own Google account. Phone and computer stay the same by themselves. Your Drive keeps a daily copy for 14 days.'
      + (isShadchan ? '' : ' It can also send a copy for Claude and bring in Claude’s updates.')),
    isShadchan ? h('p', { class: 'note', 'data-id': 'settings.online-shadchan' }, 'Devices stay the same in both modes. The copy for Claude and Claude’s updates are Single Mode only, for now.') : null,
    parts.sw,
    claudeCopy,
    h('div', { class: 'btn-row' },
      h('button', { class: 'btn', type: 'button', 'data-id': 'settings.online-sync', onClick: syncAll }, 'Sync now'),
      parts.joinBtn),
    statusLine, errorLine, question, parts.pwBtn, parts.clashBox,
    IB ? inboxLine : null,
    IB ? askSw : null,
    h('p', { class: 'note', 'data-id': 'settings.online-privacy' }, 'Privacy: the device file is locked with your sync password. The sheet and “ZugDesk for Claude” are not locked and hold other people’s details: never share them or turn on “Anyone with the link”.'),
    h('div', { class: 'btn-row' }, parts.addBtn),
    h('details', { class: 'claude-text', 'data-id': 'settings.online-steps', open: !connected || null },
      h('summary', {}, 'How to set it up (once)'),
      h('ol', { class: 'online-steps' }, STEPS.map(s => h('li', {}, s)))),
    h('details', { class: 'claude-text', 'data-id': 'settings.online-connection', open: (!connected && !!c.address) || null },
      h('summary', {}, 'Connection: address, script, key'),
      h('label', { class: 'field', 'data-id': 'settings.online-address-field' }, h('span', { class: 'note' }, 'Web app address'), address),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn', type: 'button', 'data-id': 'settings.online-copy-script', onClick: async () => {
          try { await copyText(await sync.scriptText(), 'Script copied. Paste it into Apps Script.'); }
          catch { toast('Could not load the script. Try again when online.', 4000); }
        } }, 'Copy the script'),
        h('button', { class: 'btn', type: 'button', 'data-id': 'settings.online-test', onClick: async () => {
          saveAddress(address.value);
          const r = await sync.testConnection();
          if (r.ok) sync.setConfig({ error: '' });
          toast(r.text, 5000);
        } }, 'Test connection')),
      h('p', { class: 'note' }, UPDATE_STEPS),
      h('p', { class: 'note' }, 'New key: the old one stops working. You then update the script and join your other devices again.'),
      h('button', { class: 'btn', type: 'button', 'data-id': 'settings.online-new-key', onClick: async () => {
        if (await confirmDialog({ title: 'Make a new key?', text: 'The old key stops working. Afterwards: Copy the script, paste it into Apps Script and deploy a new version. Then join your other devices again with a new code.', ok: 'New key', dataId: 'settings.online-new-key-dialog' })) {
          sync.newKey(); toast('New key made. Now copy the script again.', 5000);
        }
      } }, 'New key'),
      h('p', { class: 'note' }, 'To cut the link fully: Apps Script → Deploy → Manage deployments → Archive. Switching off here only stops this device.')),
    h('details', { class: 'claude-text', 'data-id': 'settings.online-daily' },
      h('summary', {}, 'Something went wrong? Daily copies'),
      h('p', { class: 'note' }, 'Your Drive keeps a copy a day for 14 days: folder “ZugDesk” → “Daily copies”. To use one: download it here, then Backup → Import backup → the file → your sync password → Merge. What was lost comes back; newer changes stay.')),
    parts.more);
  if (keepOpen ?? (ds.getConfig().on || c.on)) node.open = true;
  node.addEventListener('toggle', () => { keepOpen = node.open; });
  return node;
}
