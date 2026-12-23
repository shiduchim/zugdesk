// Settings — appearance, Show labels, Contacts view, demo data, backup/restore, reset.
import * as store from '../js/store.js';
import { h, icon, section, toast, confirmDialog } from '../js/ui.js';
// A section that opens on tap (Settings stays short: the most used parts are at the top, owner request).
const fold = (title, dataId, ...kids) => h('details', { class: 'section set-fold', 'data-id': dataId }, h('summary', { class: 'section-head' }, h('div', { class: 'eyebrow' }, title)), ...kids);
import { LAYOUTS, SORTS, load as loadData } from './contacts-data.js';
import { viewSheet } from './contacts-panels.js';
import { MODE, isShadchan, switchMode } from '../js/mode.js';
import { exportSheet, importBackup } from './backup-sheet.js';
import { CLAUDE_INSTRUCTIONS, FORMAT_VERSION, copyInstructions } from './claude-import.js';
import { onlineSection, cleanup as cleanupOnline } from './settings-online.js';
import { waSection, cleanup as cleanupWa } from './settings-wa.js';

let unsub = null;

let gen = 0; // bumps on every render/destroy so stale async work never paints another page

export async function render(root) {
  unsub && unsub(); unsub = null; // never stack listeners when Settings redraws itself
  const token = ++gen;
  const live = () => token === gen;
  const prefs = store.getPrefs();
  const c = await store.counts();
  // The demo is counted by what each mode is about: contacts in Single Mode, singles in Shadchan Mode.
  const all = isShadchan ? await store.people.list() : await store.contacts.list();
  const [kept, deleted] = await Promise.all([store.storageState(), store.listDeleted()]);
  if (!live()) return;
  const demoCount = all.filter(x => x.demo).length;
  const ownCount = all.length - demoCount;
  const demoFull = isShadchan ? store.SH_DEMO_SINGLES : store.FULL_DEMO_SEED;
  const lastBackup = store.lastBackupAt();
  root.classList.add('settings');

  const toggle = (id, label, hint, checked, onChange) => h('label', { class: 'toggle', 'data-id': id },
    h('span', { class: 'toggle-text' }, label, h('small', {}, hint)),
    h('input', { type: 'checkbox', role: 'switch', checked: checked || null, onChange: (e) => onChange(e.target.checked) }));

  const radio = (name, value, label, hint, current, onChange) => h('label', {},
    h('input', { type: 'radio', name, value, checked: current === value || null, onChange: () => onChange(value) }),
    h('span', {}, label, h('small', {}, hint)));

  const online = await onlineSection(fold, toggle);
  let devOn = false; // "Online with my Google" on: no need to explain moving a backup file by hand
  try { devOn = !!JSON.parse(localStorage.getItem(store.DEVSYNC_KEY) || '{}').on; } catch {}
  if (!live()) return;

  const fileInput = h('input', { type: 'file', accept: 'application/json,.json', 'data-id': 'settings.import-file', onChange: async (e) => { const f = e.target.files[0]; e.target.value = ''; await importBackup(f); } });

  root.append(...[ // filter: a mode-only section is null in the other mode (append would print "null")
    h('div', { class: 'page-head' }, h('h1', {}, 'Settings')),

    section('Mode', 'settings.mode',
      h('div', { class: 'radio-list', 'data-id': 'settings.mode-choice' },
        radio('mode', 'single', 'Single', 'For me: my shadchanim, ideas, shidduchim, profile', MODE, switchMode),
        radio('mode', 'shadchan', 'Shadchan', 'For a shadchan: guys, girls, shidduchim and contacts', MODE, switchMode)),
      h('p', { class: 'note' }, 'Each mode keeps its own records. Nothing mixes.')),

    section('Backup', 'settings.backup',
      h('p', { class: 'note' }, 'Everything is only on this device. Export saves one locked file (both modes) to keep or move. A forgotten password cannot be recovered.'),
      devOn ? null : h('p', { class: 'note', 'data-id': 'settings.in-step' }, 'To move by hand: Export backup here, send yourself the file, then Import backup on the other device and choose Merge. The newest change wins.'),
      h('p', { class: 'note', 'data-id': 'settings.last-backup' }, lastBackup ? `Last backup: ${store.formatDate(lastBackup)}.` : 'No backup yet.'),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn', 'data-id': 'settings.export-btn', onClick: async () => {
          if (await exportSheet() === 'made' && live()) { root.innerHTML = ''; render(root); }
        } }, h('span', { html: icon('download') }).firstChild, 'Export backup'),
        h('button', { class: 'btn', 'data-id': 'settings.import-btn', onClick: () => fileInput.click() }, h('span', { html: icon('upload') }).firstChild, 'Import backup'),
        fileInput),
      // Some phones clear a site's storage when space runs low, unless the browser agreed to keep it.
      kept === 'unsupported' ? null : h('p', { class: 'note', 'data-id': 'settings.storage-kept' }, kept === 'kept'
        ? 'This browser will keep your records.'
        : 'This browser may clear your records if the phone runs low on space. Installing the app on the home screen usually fixes it. Keep a backup too.'),
      kept === 'not-kept' ? h('button', { class: 'btn', 'data-id': 'settings.keep-storage-btn', onClick: async () => {
        const ok = await store.askToKeepStorage();
        toast(ok ? 'Done. Your records are kept.' : 'Not yet. Install the app on the home screen, then try again.', 5000);
        if (live()) { root.innerHTML = ''; render(root); }
      } }, 'Ask the browser to keep it') : null),

    online,

    waSection(fold, toggle), // WhatsApp (O2): Single Mode only (null in Shadchan Mode)

    section('Appearance', 'settings.appearance',
      h('div', { class: 'radio-list', 'data-id': 'settings.theme-choice' },
        radio('theme', 'light', 'Light', 'Warm light colours', prefs.theme || 'dark', (v) => store.setPref('theme', v)),
        radio('theme', 'dark', 'Dark', 'Easier at night', prefs.theme || 'dark', (v) => store.setPref('theme', v)),
        radio('theme', 'auto', 'Match my phone', 'Follows your phone’s setting', prefs.theme || 'dark', (v) => store.setPref('theme', v)))),

    section('Contacts view', 'settings.contacts-layout',
      h('p', { class: 'note' }, `Phone view now: ${(LAYOUTS.find(l => l[0] === prefs.contactsLayout) || LAYOUTS[0])[1]}. A computer always shows three areas.`),
      h('button', { class: 'btn', 'data-id': 'settings.contacts-layout-btn', onClick: async () => { await loadData(); await viewSheet(); if (live()) { root.innerHTML = ''; render(root); } } }, h('span', { html: icon('layout') }).firstChild, 'Choose Contacts view'),
      h('label', { class: 'field', 'data-id': 'settings.contacts-sort' }, h('span', { class: 'note' }, 'Default sort for Contacts'),
        h('select', { class: 'input', onChange: (e) => { store.setPref('contactsSort', e.target.value); toast('Sort saved'); } },
          SORTS.map(([v, l]) => h('option', { value: v, selected: prefs.contactsSort === v || null }, l))))),

    isShadchan ? section('Home', 'settings.home',
      h('p', { class: 'note' }, 'Choose what shows on Home, and the order.'),
      h('button', { class: 'btn', type: 'button', 'data-id': 'settings.edit-home-btn', onClick: () => import('./sh-home.js').then(m => m.editHome()) }, 'Edit Home')) : null,

    section('Recently deleted', 'settings.deleted',
      h('p', { class: 'note', 'data-id': 'settings.deleted-count' }, deleted.length
        ? `${deleted.length} deleted. You can put ${deleted.length === 1 ? 'it' : 'them'} back within ${store.KEEP_DELETED_DAYS} days.`
        : `Empty. Deleted things can be put back within ${store.KEEP_DELETED_DAYS} days.`),
      h('a', { class: 'btn', href: '#/deleted', 'data-id': 'settings.deleted-btn' }, h('span', { html: icon('trash') }).firstChild, 'Open Recently deleted')),

    fold('Help Claude edit the app', 'settings.labels',
      toggle('settings.show-labels', 'Show labels', 'Shows each element’s name. Tap one to copy it for your request (e.g. “contacts.add-btn bigger”).',
        prefs.showLabels, (v) => { store.setPref('showLabels', v); toast(v ? 'Labels on — tap one to copy its name' : 'Labels off'); })),

    fold('Claude instructions', 'settings.claude-text',
      h('p', { class: 'note' }, 'Once: in Claude, make a Project called ZugDesk and paste this text into its instructions. After that, tell Claude your call notes, copy its answer, and add it on Home with “Paste”.'),
      h('p', { class: 'note' }, `Format ${FORMAT_VERSION}. If this number changes, copy the text into Claude again.`),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn', type: 'button', 'data-id': 'settings.claude-copy', onClick: copyInstructions }, 'Copy the instructions')),
      h('details', { class: 'claude-text', 'data-id': 'settings.claude-show' },
        h('summary', {}, 'Show the text'),
        h('pre', { class: 'claude-pre', dir: 'auto' }, CLAUDE_INSTRUCTIONS)),
      h('p', { class: 'note' }, 'Privacy: in Claude, open Settings → Privacy and turn off “Help improve Claude”.')),

    fold('Install on phone', 'settings.install',
      h('p', { class: 'note' }, 'iPhone: Safari → Share → “Add to Home Screen”. Android: Chrome menu → “Install app” or “Add to Home screen”. Then it works offline.')),

    fold('Demo data', 'settings.demo',
      h('p', { class: 'note', 'data-id': 'settings.demo-count' }, isShadchan
        ? (demoCount ? `${demoCount} demo singles, ${ownCount} of your own. Removing the demo never touches yours.`
          : 'Try the app with 60 made-up singles (30 guys, 30 girls). Remove them any time; yours stay.')
        : (demoCount ? `${demoCount} demo contacts, ${ownCount} of your own. Removing the demo never touches yours.`
          : 'Try the app with 200 made-up shadchanim, ideas and shidduchim. Remove them any time; yours stay.')),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn', 'data-id': 'settings.load-demo-btn', disabled: demoCount >= demoFull || null, onClick: async () => {
          const added = await store.loadFullDemo();
          toast(added ? `Demo loaded: ${added} ${isShadchan ? 'singles' : 'contacts'}` : 'The demo is already loaded');
        } }, `Try the demo (${demoFull} ${isShadchan ? 'singles' : 'contacts'})`),
        demoCount ? h('button', { class: 'btn danger', 'data-id': 'settings.remove-demo-btn', onClick: async () => {
          if (await confirmDialog({ title: 'Remove all demo data?', text: `Removes the ${demoCount} demo ${isShadchan ? 'singles' : 'contacts'} and their records. Yours stay.`, ok: 'Remove demo data', danger: true, dataId: 'settings.remove-demo-dialog' })) {
            const n = await store.removeDemoData(); toast(`Removed ${n} demo records`);
          }
        } }, h('span', { html: icon('trash') }).firstChild, 'Remove all demo data') : null)),

    fold('About', 'settings.about',
      h('dl', { class: 'facts about' },
        fact('App', `ZugDesk v${store.APP_VERSION} · Stage ${store.STAGE}`),
        fact('Mode', isShadchan ? 'Shadchan' : 'Single'),
        fact('Data schema', `v${store.SCHEMA_VERSION}`),
        fact('Records', Object.entries(c).filter(([, n]) => n > 0).map(([k, n]) => `${k} ${n}`).join(' · ') || 'none'),
        fact('Storage', typeof indexedDB !== 'undefined' ? 'IndexedDB on this device' : 'unavailable'),
        fact('Offline', 'serviceWorker' in navigator ? (navigator.serviceWorker.controller ? 'ready' : 'installing…') : 'not supported'))),

    fold('Reset everything', 'settings.reset',
      h('p', { class: 'note' }, 'Deletes everything on this phone, in both modes. Export a backup first to keep anything.'),
      h('button', { class: 'btn danger', 'data-id': 'settings.reset-btn', onClick: async () => {
        if (await confirmDialog({ title: 'Reset everything?', text: 'Everything on this phone is deleted, in both modes. This cannot be undone.', ok: 'Reset everything', danger: true, dataId: 'settings.reset-dialog' })) {
          await store.resetAll({ reseed: true }); location.hash = '#/home';
          try { localStorage.removeItem('zugdesk.homeDrafts'); localStorage.removeItem('zugdesk.homeDrafts.shadchan'); } catch {}
          location.reload(); // start clean in the same mode (labels, theme and drafts in memory go too)
        }
      } }, 'Reset everything')),
  ].filter(Boolean));

  unsub = store.subscribe((ch) => {
    if (ch.store === 'prefs' || ch.store === 'waMessages' || ch.store === 'waChats' || !live()) return; // new WhatsApp messages must not close open sections
    clearTimeout(redrawTimer);
    redrawTimer = setTimeout(() => { if (live()) { root.innerHTML = ''; render(root); } }, 60);
  });
}
let redrawTimer = 0;
export function destroy() { unsub && unsub(); unsub = null; gen++; cleanupOnline(); cleanupWa(); clearTimeout(redrawTimer); }

function fact(k, v) { return h('div', { class: 'fact' }, h('dt', {}, k), h('dd', {}, v)); }
