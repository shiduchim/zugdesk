// Settings → "Online copy (Google Sheets)" (S8a). Single Mode only; Shadchan Mode says "coming later".
import * as store from '../js/store.js';
import { h, toast, confirmDialog } from '../js/ui.js';
import { isShadchan } from '../js/mode.js';

let stopStatus = null;
let keepOpen = null; // remembers whether the section was opened, across Settings redraws
export function cleanup() { stopStatus && stopStatus(); stopStatus = null; }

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
  'In this app tap “Copy the script”, then paste it into Apps Script (it has your own key inside). Tap the save icon.',
  'Tap Deploy → New deployment → the gear → Web app.',
  'Execute as: Me. Who has access: Anyone (not “Anyone with a Google account”). Tap Deploy.',
  'Google asks for permission: Authorize access → choose your account → “Google hasn’t verified this app” → Advanced → Go to … (unsafe) → Allow. It is your own script; it asks to use this sheet and to keep one file in your Drive.',
  'Copy the Web app address (it ends in /exec) and paste it in the box above.',
  'Tap “Test connection”. When it says Connected, switch on “Send a copy to my sheet”.',
];
const UPDATE_STEPS = 'When the app says the script is old: tap “Copy the script”, paste it over the old text in Apps Script, save, then Deploy → Manage deployments → the pencil → Version: New version → Deploy. The address stays the same. (Do not choose “New deployment”: that makes a new address.)';

export async function onlineSection(fold, toggle) {
  if (isShadchan) {
    return fold('Online copy (Google Sheets)', 'settings.online',
      h('p', { class: 'note', 'data-id': 'settings.online-later' }, 'Coming later: Shadchan Mode will get its own sheet. For now the online copy works in Single Mode only.'));
  }
  const sync = await import('../js/sync.js');
  const c = sync.getConfig();
  const statusLine = h('p', { class: 'note', 'data-id': 'settings.online-status', role: 'status' });
  const errorLine = h('p', { class: 'note online-error', 'data-id': 'settings.online-error' });
  const question = h('div', { class: 'online-question', 'data-id': 'settings.online-question' });
  const address = h('input', { class: 'input', type: 'url', inputmode: 'url', autocomplete: 'off', spellcheck: 'false', dir: 'ltr',
    placeholder: 'https://script.google.com/macros/s/…/exec', value: c.address || '', 'data-id': 'settings.online-address',
    onChange: (e) => saveAddress(e.target.value), onBlur: (e) => saveAddress(e.target.value) });
  function saveAddress(v) {
    const a = sync.cleanAddress(v);
    if (a === sync.getConfig().address) return;
    sync.setConfig({ address: a, error: a && !sync.addressLooksRight(a) ? 'This does not look like a web app address. It starts with https://script.google.com/macros/s/ and ends with /exec.' : '' });
  }

  async function runManual(opts = {}) {
    saveAddress(address.value);
    if (!sync.getConfig().on) { toast('Switch on “Send a copy to my sheet” first'); return; }
    const r = await sync.syncNow({ ...opts, manual: true });
    if (r.question) {
      const yes = await confirmDialog({ title: r.question.kind === 'big' ? 'Make the sheet match the phone?' : 'Another device?', text: r.question.text,
        ok: r.question.kind === 'big' ? 'Make it match' : 'Send from this phone', dataId: 'settings.online-question-dialog' });
      if (yes) return runManual({ ...opts, allowOther: true, allowBig: r.question.kind === 'big' || opts.allowBig });
      return;
    }
    if (r.ok) toast(r.sent || r.removed ? `Synced: ${r.sent} sent${r.removed ? `, ${r.removed} taken out` : ''}` : 'Synced: the sheet was already up to date');
    else if (r.text) toast(r.text, 5000);
  }

  function paint(s) {
    statusLine.textContent = s.busy ? (s.progress || 'Sending to your sheet…')
      : !s.on ? 'Off. Nothing leaves this phone.'
      : s.lastAt ? `On. Last synced ${store.formatDate(s.lastAt)}, ${new Date(s.lastAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.`
      : 'On. Not synced yet.';
    errorLine.textContent = s.note || s.error || '';
    errorLine.hidden = !(s.note || s.error);
    question.replaceChildren();
    question.hidden = !s.question || s.busy;
    if (s.question && !s.busy) {
      const big = s.question.kind === 'big';
      question.append(h('p', { class: 'note' }, s.question.text), h('div', { class: 'btn-row' },
        h('button', { class: 'btn', type: 'button', 'data-id': 'settings.online-question-yes', onClick: () => runManual({ allowOther: true, allowBig: big }) }, big ? 'Make it match' : 'Send from this phone'),
        h('button', { class: 'btn', type: 'button', 'data-id': 'settings.online-question-no', onClick: () => sync.setConfig({ question: null, on: false, note: 'Switched off. Nothing was sent.' }) }, 'No, switch off')));
    }
  }
  cleanup();
  stopStatus = sync.onStatus(paint);
  paint(sync.status());

  const open = keepOpen ?? c.on;
  const node = fold('Online copy (Google Sheets)', 'settings.online',
    h('p', { class: 'note' }, 'Sends a copy of your records to a Google Sheet in your own Google account, so Claude (with the Google Drive connector) can read it. One way only: the phone stays the main copy and works fully offline. The demo, Recently deleted and My Profile are not sent.'),
    h('p', { class: 'note', 'data-id': 'settings.online-privacy' }, 'Privacy: the sheet is not locked. It holds other people’s details, so keep it private: never share it or turn on “Anyone with the link”. The sheet is not a backup; keep making backup files.'),
    toggle('settings.online-switch', 'Send a copy to my sheet', 'Off by default. Sends after changes, when the app opens and with Sync now.', c.on, (v) => {
      saveAddress(address.value);
      sync.setConfig({ on: v, note: '', question: null, ...(v ? {} : { error: '' }) });
      if (v) runManual(); else toast('Online copy off');
    }),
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
      } }, 'Test connection'),
      h('button', { class: 'btn', type: 'button', 'data-id': 'settings.online-sync', onClick: () => runManual() }, 'Sync now')),
    statusLine, errorLine, question,
    h('details', { class: 'claude-text', 'data-id': 'settings.online-steps', open: !c.address || null },
      h('summary', {}, 'How to set it up (once)'),
      h('ol', { class: 'online-steps' }, STEPS.map(s => h('li', {}, s)))),
    h('details', { class: 'claude-text', 'data-id': 'settings.online-more' },
      h('summary', {}, 'Update the script · new key · cut the link'),
      h('p', { class: 'note' }, UPDATE_STEPS),
      h('p', { class: 'note' }, 'New key: makes a new secret key. Then copy the script again, paste it in and deploy a new version, or sending stops.'),
      h('button', { class: 'btn', type: 'button', 'data-id': 'settings.online-new-key', onClick: async () => {
        if (await confirmDialog({ title: 'Make a new key?', text: 'The old key stops working. Afterwards: Copy the script, paste it into Apps Script and deploy a new version. If you keep your devices the same, join them again with a new code.', ok: 'New key', dataId: 'settings.online-new-key-dialog' })) {
          sync.newKey(); toast('New key made. Now copy the script again.', 5000);
        }
      } }, 'New key'),
      h('p', { class: 'note' }, 'To cut the link completely: in Apps Script, Deploy → Manage deployments → Archive. Switching off here stops this phone from sending.')));
  if (open) node.open = true;
  node.addEventListener('toggle', () => { keepOpen = node.open; });
  return node;
}
