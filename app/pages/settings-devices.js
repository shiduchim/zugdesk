// Settings → "Keep my devices the same" (S9a). Both modes (the locked file holds both).
// Uses the same script and connection as the online copy (S8a); the other device joins with a code.
import * as store from '../js/store.js';
import { h, toast, confirmDialog, sheet } from '../js/ui.js';
import { exportSheet } from './backup-sheet.js';

let stopStatus = null;
let keepOpen = null;
export function cleanup() { stopStatus && stopStatus(); stopStatus = null; }

const KIND = { people: 'Suggested person', contacts: 'Contact', offers: 'Shidduch', tries: 'Try', dateEvents: 'Date', stageEvents: 'History line',
  notes: 'Note', events: 'Conversation', followUps: 'To do', sources: 'Original text', interests: 'Interest', folders: 'Folder', profile: 'My Profile',
  profileVersions: 'Profile version', shares: 'Share', activity: 'History line' };
function clashName(c) {
  const r = c.lost || {};
  const name = c.store === 'contacts' ? store.displayName(r) : c.store === 'people' ? store.personName(r)
    : String(r.name || r.title || r.text || r.what || '').slice(0, 60);
  return `${KIND[c.store] || c.store}${name ? ': ' + name : ''}`;
}
const when = (iso) => iso ? `${store.formatDate(iso)}, ${new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : '';

const STEPS = [
  'On the device that is already connected to your sheet (Settings → Online copy says Connected): if the app says the script is old, update it first (Online copy → “Update the script”).',
  'There: switch on “Keep my devices the same” and choose a sync password. Write it down: it cannot be recovered.',
  'There: tap “Add another device” → Copy the code. Send it to yourself (for example WhatsApp to yourself or an email) and open it on the other device.',
  'On the other device: Settings → Keep my devices the same → “Join with a code” → paste the code → type the same sync password.',
  'If that device has records of its own, it offers a backup file first. Then both devices hold everything. After that it runs by itself.',
];

// Password sheet. `existing` = a file is there already, so one field (it must open the file); otherwise twice.
function askPassword(existing, { title, run }) {
  const pw = h('input', { class: 'input', type: 'password', autocomplete: existing ? 'current-password' : 'new-password', 'data-id': 'settings.devices-pw' });
  const pw2 = h('input', { class: 'input', type: 'password', autocomplete: 'new-password', 'data-id': 'settings.devices-pw-again' });
  const show = h('input', { type: 'checkbox', 'data-id': 'settings.devices-pw-show', onChange: (e) => { pw.type = pw2.type = e.target.checked ? 'text' : 'password'; } });
  const msg = h('p', { class: 'note online-error', 'data-id': 'settings.devices-pw-msg', role: 'status' });
  const body = [
    h('p', { class: 'note' }, existing
      ? 'Type the sync password you chose on your other device.'
      : 'Choose a sync password. It locks the file in your Drive, so only your devices can open it. Use the same one on every device. Write it down: a forgotten password cannot be recovered.'),
    h('label', { class: 'field' }, h('span', { class: 'note' }, 'Sync password'), pw),
    existing ? null : h('label', { class: 'field' }, h('span', { class: 'note' }, 'The same password again'), pw2),
    h('label', { class: 'backup-check' }, show, h('span', {}, 'Show the password')),
    msg,
  ].filter(Boolean);
  setTimeout(() => pw.focus(), 50);
  return sheet({ title, dataId: 'settings.devices-pw-sheet', body, actions: [{ id: 'ok', label: 'OK', primary: true, run: async () => {
    if (pw.value.length < 4) { msg.textContent = 'At least 4 characters.'; return false; }
    if (!existing && pw.value !== pw2.value) { msg.textContent = 'The two passwords are not the same.'; return false; }
    msg.textContent = 'Checking…';
    const r = await run(pw.value);
    if (!r.ok) { msg.textContent = r.text; return false; }
    return 'ok';
  } }] });
}

export async function devicesSection(fold, toggle) {
  const ds = await import('../js/devsync.js');
  const c = ds.getConfig();
  const statusLine = h('p', { class: 'note', 'data-id': 'settings.devices-status', role: 'status' });
  const errorLine = h('p', { class: 'note online-error', 'data-id': 'settings.devices-error' });
  const pwBtn = h('button', { class: 'btn', type: 'button', 'data-id': 'settings.devices-password-btn', onClick: () => typePassword() }, 'Type the sync password');
  const clashBox = h('div', { class: 'devices-clashes', 'data-id': 'settings.devices-clashes' });
  const sw = toggle('settings.devices-switch', 'Keep my devices the same', 'Off by default. Phone and computer send each other their changes, locked with your sync password.', c.on, (v) => v ? turnOn() : turnOff());
  const swBox = sw.querySelector('input');

  async function typePassword() {
    const info = await ds.remoteInfo();
    if (!info.ok) { toast(info.text, 5000); return false; }
    const r = await askPassword(info.rev > 0, { title: 'Sync password', run: (p) => ds.setPassword(p) });
    if (r !== 'ok') return false;
    if (ds.getConfig().on) runNow();
    return true;
  }

  async function turnOn() {
    swBox.checked = false;
    if (!ds.connected()) { toast(ds.MESSAGES.noAddress, 5000); return; }
    const info = await ds.remoteInfo();
    if (!info.ok) { toast(info.text, 5000); return; }
    if (!(await ds.hasPassword()) || ds.getConfig().needPassword) {
      const r = await askPassword(info.rev > 0, { title: 'Sync password', run: (p) => ds.setPassword(p) });
      if (r !== 'ok') return;
    }
    if (info.rev > 0) {
      // First join: records of this device's own are merged with the other device's; offer a backup file first.
      const own = await store.ownRecordCount();
      if (own > 0) {
        const pick = await sheet({ title: 'This device has its own records', dataId: 'settings.devices-first', body: [
          h('p', { class: 'note' }, 'They will be put together with your other device’s records (for a record on both, the copy changed last is kept). Making a backup file first is safer.')],
          actions: [{ id: 'backup', label: 'Make a backup first', primary: true }, { id: 'go', label: 'Go on without' }] });
        if (!pick) return;
        if (pick === 'backup') { const made = await exportSheet(); if (!made) return; }
      } else if ([...await store.contacts.list(), ...await store.people.list()].some(r => r.demo)) {
        if (await confirmDialog({ title: 'Take the demo out?', text: 'This device has only the demo. Take it out, so only your real records are here?', ok: 'Take it out', cancel: 'Keep it', dataId: 'settings.devices-demo-dialog' })) {
          await store.removeDemoData();
        }
      }
    }
    swBox.checked = true;
    const r = await ds.switchOn();
    report(r, true);
  }
  async function turnOff() {
    ds.switchOff();
    toast('Devices no longer kept the same. Records stay on this device.');
  }
  function report(r, first) {
    if (r.ok) {
      const got = r.pulled ? r.pulled.total : 0;
      toast(first ? (got ? `Joined: ${got} records came in from your other device.` : 'On. Your records are in your Drive, locked.') : got ? `In step: ${got} records came in.` : 'In step.', 5000);
    } else if (r.text) toast(r.text, 6000);
  }
  async function runNow() {
    if (!ds.getConfig().on) { toast('Switch on “Keep my devices the same” first'); return; }
    report(await ds.syncNow(), false);
  }

  async function paintClashes() {
    let list = [];
    try { list = await ds.listClashes(); } catch {}
    clashBox.replaceChildren();
    clashBox.hidden = !list.length;
    if (!list.length) return;
    clashBox.append(
      h('p', { class: 'note' }, `Changed on both devices (${list.length}). The copy changed last was kept. The other copy is here: Restore makes it the current one again.`),
      h('ul', { class: 'devices-clash-list' }, list.slice(0, 30).map(x => h('li', {},
        h('span', { class: 'grow' }, clashName(x), h('small', {}, ` · kept aside ${when(x.at)}`)),
        h('button', { class: 'btn', type: 'button', 'data-id': 'settings.devices-clash-restore', onClick: async () => {
          if (await ds.restoreClash(x.id)) toast('Restored. It goes to your other device at the next sync.');
          paintClashes();
        } }, 'Restore')))),
      h('button', { class: 'btn', type: 'button', 'data-id': 'settings.devices-clash-clear', onClick: async () => { await ds.clearClashes(); paintClashes(); } }, 'Clear this list'));
  }

  function paint(s) {
    swBox.checked = !!s.on;
    statusLine.textContent = s.busy ? 'Getting in step…'
      : !s.on ? 'Off. This device keeps its records to itself.'
      : s.lastAt ? `On. Last in step ${when(s.lastAt)}.`
      : 'On. Not in step yet.';
    errorLine.textContent = s.note || s.error || '';
    errorLine.hidden = !(s.note || s.error);
    pwBtn.style.display = s.on && s.needPassword ? '' : 'none'; // .btn's display beats the hidden attribute
    if (!s.busy) paintClashes();
  }
  cleanup();
  stopStatus = ds.onStatus(paint);
  paint(ds.status());

  const node = fold('Keep my devices the same', 'settings.devices',
    h('p', { class: 'note' }, 'Your phone and your computer show the same records, by themselves: after a change, when the app opens and every few minutes while it is open. It uses the script in your Google Sheet (Online copy) to keep one locked file in your Drive, folder “ZugDesk”.'),
    h('p', { class: 'note', 'data-id': 'settings.devices-privacy' }, 'The file is locked with your sync password before it leaves the device: Google and the script see only scrambled data. Not included: settings (each device keeps its own), the demo and attached files or voice notes (later).'),
    sw,
    h('div', { class: 'btn-row' },
      h('button', { class: 'btn', type: 'button', 'data-id': 'settings.devices-sync', onClick: runNow }, 'Sync now'),
      h('button', { class: 'btn', type: 'button', 'data-id': 'settings.devices-add', onClick: addDevice }, 'Add another device'),
      h('button', { class: 'btn', type: 'button', 'data-id': 'settings.devices-join', onClick: join }, 'Join with a code')),
    statusLine, errorLine, pwBtn, clashBox,
    h('details', { class: 'claude-text', 'data-id': 'settings.devices-steps', open: !c.on || null },
      h('summary', {}, 'How to set it up (once)'),
      h('ol', { class: 'online-steps' }, STEPS.map(s => h('li', {}, s)))),
    h('details', { class: 'claude-text', 'data-id': 'settings.devices-more' },
      h('summary', {}, 'Forgot the password · forget it here'),
      h('p', { class: 'note' }, 'Forgot the sync password: choose a new one here. The file starts again from this device’s records; on your other devices, type the new password when they ask (what they changed meanwhile is kept and sent).'),
      h('button', { class: 'btn', type: 'button', 'data-id': 'settings.devices-start-over', onClick: startOver }, 'Choose a new password'),
      h('p', { class: 'note' }, 'Forget the password on this device: it stops syncing until the password is typed again.'),
      h('button', { class: 'btn', type: 'button', 'data-id': 'settings.devices-forget', onClick: async () => { await ds.forgetPassword(); toast('Password forgotten on this device'); } }, 'Forget the password here')));

  async function addDevice() {
    const code = ds.connectionCode();
    if (!code) { toast(ds.MESSAGES.noAddress, 5000); return; }
    if (!ds.getConfig().on) { toast('Switch on “Keep my devices the same” here first, then add the other device.', 5000); return; }
    const box = h('textarea', { class: 'input devices-code', readonly: true, rows: 4, dir: 'ltr', 'data-id': 'settings.devices-code' }, code);
    await sheet({ title: 'Add another device', dataId: 'settings.devices-add-sheet', body: [
      h('p', { class: 'note' }, 'Copy this code and open it on the other device: Settings → Keep my devices the same → Join with a code. It will also ask for your sync password.'),
      box,
      h('p', { class: 'note', 'data-id': 'settings.devices-code-warn' }, 'Keep the code to yourself, like a key. On its own it cannot open your records (that needs the sync password), but it lets a device use your sheet.')],
      actions: [{ id: 'copy', label: 'Copy the code', primary: true, run: async () => {
        try { await navigator.clipboard.writeText(code); toast('Code copied', 4000); }
        catch { box.select(); let ok = false; try { ok = document.execCommand('copy'); } catch {} toast(ok ? 'Code copied' : 'Select the code and copy it by hand.', 4000); }
        return false;
      } }] });
  }

  async function join() {
    const box = h('textarea', { class: 'input devices-code', rows: 4, dir: 'ltr', spellcheck: 'false', 'data-id': 'settings.devices-join-code', placeholder: 'ZUGDESK-JOIN-1:…' });
    const msg = h('p', { class: 'note online-error', 'data-id': 'settings.devices-join-msg', role: 'status' });
    let parsed = null;
    const r = await sheet({ title: 'Join with a code', dataId: 'settings.devices-join-sheet', body: [
      h('p', { class: 'note' }, 'Paste the code from your other device (there: Add another device → Copy the code).'), box, msg],
      actions: [{ id: 'go', label: 'Join', primary: true, run: () => {
        parsed = ds.readCode(box.value);
        if (!parsed) { msg.textContent = 'This is not a whole connection code. Copy it again on the other device.'; return false; }
        return 'go';
      } }] });
    if (r !== 'go' || !parsed) return;
    const sheetNow = (await import('../js/sync.js')).getConfig();
    if (sheetNow.address && (sheetNow.address !== parsed.address || sheetNow.key !== parsed.key)) {
      if (!(await confirmDialog({ title: 'Use the other device’s sheet?', text: 'This device was connected to a sheet of its own. From now on it uses the same sheet as your other device.', ok: 'Use it', dataId: 'settings.devices-join-dialog' }))) return;
    }
    ds.useCode(parsed);
    if (ds.getConfig().on) ds.switchOff();
    await ds.forgetPassword(); // the password must open THIS sheet's file
    await turnOn();
  }

  async function startOver() {
    if (!ds.connected()) { toast(ds.MESSAGES.noAddress, 5000); return; }
    if (!(await confirmDialog({ title: 'Choose a new password?', text: 'The locked file in your Drive starts again from this device’s records. Your other devices will ask for the new password.', ok: 'New password', dataId: 'settings.devices-start-over-dialog' }))) return;
    const r = await askPassword(false, { title: 'New sync password', run: (p) => ds.startOver(p) });
    if (r === 'ok') toast('New password set. Type it on your other devices when they ask.', 5000);
  }

  if (keepOpen ?? c.on) node.open = true;
  node.addEventListener('toggle', () => { keepOpen = node.open; });
  return node;
}
