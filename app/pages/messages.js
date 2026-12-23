// Messages (WhatsApp, stage O1): the chat list and one chat. Single Mode only.
// All the work with the function is in js/wa.js; this page only shows records and calls it.
//   #/messages            list: All / New (numbers that are not a contact), search, unread counts
//   #/messages/:chatId    one chat: bubbles, ticks, files, labels (Chat / Profile / Contact card), reply box,
//                         24-hour note; after 24 hours: free SMS button first, then a paid template (cost shown)
// Nothing is saved to Contacts or Ideas without a tap (spec/whatsapp/plan.md, "Routing").
import * as store from '../js/store.js';
import * as wa from '../js/wa.js';
import { KINDS, kindLabel, contactCards } from '../js/wa-route.js';
import { h, icon, toast, sheet } from '../js/ui.js';
import { navigate } from '../js/router.js';

const MAX_FILE = 16 * 1024 * 1024; // kept on the phone until it is sent, so not too big
const TEMPLATE_COST = 'about 4 cents';
// Templates the owner can send after 24 hours. Their own (approved by Meta) come in stage O5.
const TEMPLATES = [
  { name: 'hello_world', lang: 'en_US', text: 'Hello World. Welcome and congratulations!… (Meta’s test message)', note: 'Meta’s ready-made test message. Works only from the free test number.' },
];

const ico = (n) => h('span', { class: 'ico', html: icon(n) }).firstChild;
let root = null, gen = 0, unsub = null, unStatus = null, timer = 0;
let view = { tab: 'all', q: '' };      // the list's tab and search, kept while the app is open
const drafts = new Map();              // chatId -> text typed but not sent

export function destroy() { root = null; gen++; unsub && unsub(); unsub = null; unStatus && unStatus(); unStatus = null; clearTimeout(timer); }

export async function render(container, params = {}) {
  destroy();
  root = container;
  root.classList.add('wa-page');
  const token = ++gen;
  const live = () => token === gen && root;
  if (!wa.AVAILABLE) { root.append(h('p', { class: 'empty' }, 'Messages are in Single Mode only for now.')); return; }
  const chatId = params.chatId || null;
  const redraw = chatId ? await chatView(chatId, live) : await listView(live);
  if (!live()) return;
  unsub = store.subscribe((ch) => {
    if (!['waMessages', 'waChats', 'contacts', 'sources', '*'].includes(ch.store)) return;
    clearTimeout(timer); timer = setTimeout(() => live() && redraw(), 150);
  });
  unStatus = wa.onStatus(() => live() && redraw({ statusOnly: true }));
  wa.round(); // look for new messages now (does nothing while WhatsApp is off)
}

// ---------- small helpers ----------
const time = (iso) => iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
function when(iso) {
  if (!iso) return '';
  const d = new Date(iso), today = new Date();
  if (d.toDateString() === today.toDateString()) return time(iso);
  const y = new Date(today); y.setDate(today.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return 'Yesterday';
  return store.formatDate(iso);
}
const initial = (name) => (String(name || '').trim()[0] || '?').toUpperCase();
const size = (n) => !n ? '' : n < 1024 * 1024 ? Math.max(1, Math.round(n / 1024)) + ' KB' : (n / 1024 / 1024).toFixed(1) + ' MB';
function preview(m) {
  if (!m) return '';
  const what = { image: 'Picture', video: 'Video', audio: m.media && m.media.voice ? 'Voice message' : 'Audio', document: 'File', sticker: 'Sticker', contacts: 'Contact card', location: 'Location', template: 'Template' }[m.type];
  const text = m.text || (m.type === 'document' && m.media ? m.media.name : '') || (m.type === 'contacts' ? (contactCards(m)[0] || {}).name : '') || '';
  return [m.dir === 'out' ? 'You:' : '', what && m.type !== 'template' ? what + (text ? ':' : '') : '', text].filter(Boolean).join(' ');
}
function statusLine() {
  const c = wa.status();
  if (!c.on) return h('div', { class: 'callout', 'data-id': 'messages.off' }, 'WhatsApp is switched off. ',
    h('a', { href: '#/settings', 'data-id': 'messages.off-link' }, 'Settings → WhatsApp'), ' switches it on.');
  if (c.error) return h('div', { class: 'callout warn', 'data-id': 'messages.error', role: 'status' }, c.error);
  return null;
}

// ---------- the list ----------
async function listView(live) {
  const search = h('input', { class: 'input', type: 'search', placeholder: 'Search name, number or words', value: view.q, dir: 'auto', 'data-id': 'messages.search',
    onInput: (e) => { view.q = e.target.value; paint(); } });
  const tabs = h('div', { class: 'wa-tabs', role: 'tablist', 'data-id': 'messages.tabs' });
  const status = h('div', { class: 'wa-status' });
  const list = h('div', { class: 'wa-list', 'data-id': 'messages.list' });
  const lastLine = h('p', { class: 'note', 'data-id': 'messages.last-check' });
  const check = h('button', { class: 'btn small', type: 'button', 'data-id': 'messages.check-btn', onClick: async () => {
    if (!wa.getConfig().on) { toast(wa.MESSAGES.off, 4000); return; }
    const r = await wa.round();
    if (r && r.ok === false && r.text) toast(r.text, 5000); else toast(r && r.changed ? `${r.changed} new` : 'Up to date');
  } }, 'Check now');
  root.append(h('div', { class: 'page-head' }, h('h1', {}, 'Messages'), check), status, search, tabs, list, lastLine);

  let chats = [];
  async function load() { chats = await wa.listChats(); }
  function paint() {
    const q = view.q.trim().toLowerCase(), qd = q.replace(/\D/g, '');
    const fresh = chats.filter(c => c.isNew);
    const shown = (view.tab === 'new' ? fresh : chats).filter(c => !q
      || c.name.toLowerCase().includes(q) || (c.senderName || '').toLowerCase().includes(q)
      || (qd.length >= 3 && c.number.includes(qd)) || (c.last && (c.last.text || '').toLowerCase().includes(q)));
    tabs.innerHTML = '';
    for (const [id, label, n] of [['all', 'All', chats.length], ['new', 'New', fresh.length]]) {
      tabs.append(h('button', { type: 'button', class: 'wa-tab', role: 'tab', 'aria-selected': view.tab === id ? 'true' : 'false', 'data-id': 'messages.tab-' + id,
        onClick: () => { view.tab = id; paint(); } }, label, n ? h('span', { class: 'wa-tab-n' }, String(n)) : null));
    }
    list.innerHTML = '';
    if (!chats.length) list.append(h('p', { class: 'empty', 'data-id': 'messages.empty' }, wa.getConfig().on ? 'No messages yet. New WhatsApp messages show here.' : 'No messages.'));
    else if (!shown.length) list.append(h('p', { class: 'empty' }, view.tab === 'new' && !q ? 'Nobody new. Messages from numbers that are not in Contacts show here.' : 'Nothing matches.'));
    if (view.tab === 'new' && shown.length) list.append(h('p', { class: 'note', 'data-id': 'messages.new-note' }, 'These numbers are not in your Contacts yet. Open a chat to add the person as a shadchan.'));
    for (const c of shown) {
      list.append(h('a', { class: 'wa-row' + (c.unread ? ' unread' : ''), href: '#/messages/' + encodeURIComponent(c.id), 'data-id': 'messages.row' },
        h('span', { class: 'avatar' }, initial(c.name)),
        h('span', { class: 'row-main' },
          h('span', { class: 'wa-row-top' }, h('span', { class: 'row-title', dir: 'auto' }, c.name), h('span', { class: 'wa-when' }, when(c.lastAt))),
          h('span', { class: 'wa-row-bottom' },
            c.last && c.last.dir === 'out' ? tickEl(c.last) : null,
            h('span', { class: 'row-sub', dir: 'auto' }, preview(c.last)),
            c.isNew ? h('span', { class: 'chip wa-chip' }, 'New') : null,
            c.toFile ? h('span', { class: 'chip wa-chip file', title: 'Profiles or contact cards not added yet' }, `${c.toFile} to add`) : null,
            c.unread ? h('b', { class: 'wa-unread', 'aria-label': `${c.unread} unread` }, String(c.unread)) : null))));
    }
    paintStatus();
  }
  function paintStatus() {
    status.innerHTML = ''; const s = statusLine(); if (s) status.append(s);
    const c = wa.status();
    lastLine.textContent = c.busy ? 'Checking…' : c.on && c.lastAt ? `Last checked ${when(c.lastAt)}${when(c.lastAt).includes(':') ? '' : ', ' + time(c.lastAt)}.` : '';
  }
  await load();
  if (!live()) return () => {};
  paint();
  return async ({ statusOnly } = {}) => { if (statusOnly) return paintStatus(); await load(); if (live()) paint(); };
}

// Ticks: clock (waiting on this phone), one (sent), two (delivered), two blue (read), failed.
function tickEl(m) {
  const t = wa.tickOf(m);
  if (!t) return null;
  const [name, label] = { clock: ['clock', 'Waiting to send'], one: ['check', 'Sent'], two: ['check2', 'Delivered'], read: ['check2', 'Read'], failed: ['info', 'Not sent'] }[t];
  return h('span', { class: 'wa-tick ' + t, title: label, 'aria-label': label, html: icon(name) });
}

// ---------- one chat ----------
async function chatView(chatId, live) {
  const head = h('div', { class: 'wa-head', 'data-id': 'messages.chat-head' });
  const status = h('div', { class: 'wa-status' });
  const thread = h('div', { class: 'wa-thread', 'data-id': 'messages.thread', role: 'log', 'aria-live': 'polite' });
  const foot = h('div', { class: 'wa-foot', 'data-id': 'messages.foot' });
  root.append(head, status, thread, foot);

  let chat = null, msgs = [], contacts = [], sources = [], footKey = '';
  const urlOf = new Map(); // message id -> loaded picture address
  async function load() {
    [chat, msgs, contacts, sources] = await Promise.all([
      wa.listChats().then(l => l.find(c => c.id === chatId) || null), wa.messagesFor(chatId), store.contacts.list(), store.sources.list()]);
  }
  await load();
  if (!live()) return () => {};
  if (!chat) {
    root.innerHTML = '';
    root.append(h('p', { class: 'empty' }, 'This chat has no messages on this phone.'), h('a', { class: 'btn', href: '#/messages', 'data-id': 'messages.back-empty' }, 'Back to Messages'));
    return () => {};
  }

  function paintHead() {
    head.innerHTML = '';
    const contact = chat.contactId ? contacts.find(c => c.id === chat.contactId) : null;
    head.append(
      h('a', { class: 'icon-btn', href: '#/messages', 'aria-label': 'Back to Messages', 'data-id': 'messages.back', html: icon('back') }),
      h('span', { class: 'avatar' }, initial(chat.name)),
      h('span', { class: 'row-main' },
        h('span', { class: 'row-title', dir: 'auto' }, chat.name),
        h('span', { class: 'row-sub', dir: 'ltr' }, chat.number || 'Number hidden', chat.isNew && chat.senderName ? ' · ' : '', chat.isNew && chat.senderName ? h('span', { dir: 'auto' }, 'WhatsApp name: ' + chat.senderName) : null)),
      contact ? h('a', { class: 'btn small', href: '#/contacts/' + encodeURIComponent(contact.id), 'data-id': 'messages.open-contact' }, 'Contact')
        : h('button', { class: 'btn small', type: 'button', 'data-id': 'messages.add-sender', onClick: () => addShadchan({ name: chat.senderName, phone: chat.number }) }, 'Add shadchan'));
  }

  function paintThread() {
    const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 80;
    thread.innerHTML = '';
    let day = '';
    const byWamid = new Map(msgs.filter(m => m.wamid).map(m => [m.wamid, m]));
    const reactions = new Map();
    for (const m of msgs) if (m.type === 'reaction' && m.reaction && m.reaction.wamid) reactions.set(m.reaction.wamid, m.reaction.emoji || '');
    for (const m of msgs) {
      if (m.type === 'reaction') continue;
      const d = new Date(m.at).toDateString();
      if (d !== day) { day = d; thread.append(h('div', { class: 'wa-day' }, when(m.at).includes(':') ? 'Today' : when(m.at))); }
      thread.append(bubble(m, byWamid, reactions.get(m.wamid)));
    }
    if (!thread.children.length) thread.append(h('p', { class: 'empty' }, 'No messages yet.'));
    if (atBottom || !paintThread.done) requestAnimationFrame(() => window.scrollTo(0, document.documentElement.scrollHeight));
    paintThread.done = true;
  }

  function bubble(m, byWamid, reaction) {
    const out = m.dir === 'out';
    const quoted = m.replyTo && byWamid.get(m.replyTo);
    const b = h('div', { class: 'wa-msg ' + (out ? 'out' : 'in') + (m.status === 'failed' ? ' failed' : ''), 'data-id': out ? 'messages.msg-out' : 'messages.msg-in' },
      m.forwarded ? h('div', { class: 'wa-fwd' }, 'Forwarded') : null,
      quoted ? h('div', { class: 'wa-quote', dir: 'auto' }, preview(quoted)) : null,
      body(m),
      h('div', { class: 'wa-meta' }, m.paid ? h('span', { title: 'Paid template' }, 'paid · ') : null, time(m.at), out ? tickEl(m) : null),
      reaction ? h('span', { class: 'wa-reaction', title: 'Reaction' }, reaction) : null);
    if (m.status === 'failed') {
      b.append(h('div', { class: 'wa-failed', 'data-id': 'messages.failed' },
        h('span', {}, 'Not sent: ' + ((m.error && (m.error.detail || m.error.title)) || 'WhatsApp refused it.')),
        m.media ? null : h('button', { class: 'linkish', type: 'button', 'data-id': 'messages.retry', onClick: async () => {
          const r = await wa.resend(m.id); if (!r.ok) toast(r.text, 5000);
        } }, 'Try again')));
    }
    if (!out) b.append(labelRow(m));
    return h('div', { class: 'wa-line ' + (out ? 'out' : 'in') }, b);
  }

  function body(m) {
    const kids = [];
    if (m.media && (m.type === 'image' || m.type === 'sticker')) {
      const img = h('img', { class: 'wa-img', alt: m.media ? m.media.name || 'Picture' : 'Picture', 'data-id': 'messages.picture' });
      const holder = h('button', { class: 'wa-imgbox', type: 'button', 'aria-label': 'Open picture', onClick: () => openFile(m) }, img);
      if (urlOf.has(m.id)) img.src = urlOf.get(m.id);
      else wa.mediaUrl(m).then(u => { urlOf.set(m.id, u); img.src = u; }).catch(() => { holder.replaceWith(fileRow(m, 'Picture')); });
      kids.push(holder);
    } else if (m.media) {
      kids.push(fileRow(m, { audio: m.media.voice ? 'Voice message' : 'Audio', video: 'Video' }[m.type] || ''));
    }
    if (m.type === 'contacts') {
      for (const card of contactCards(m)) {
        const known = card.numbers.map(n => wa.findContact(n, contacts)).find(Boolean);
        if (known && !m.filed) wa.setFiled(m.id, { contactId: known.id }); // already in Contacts: nothing left to add
        kids.push(h('div', { class: 'wa-card', 'data-id': 'messages.contact-card' },
          h('b', { dir: 'auto' }, card.name || 'No name'),
          ...card.numbers.map(n => h('div', { class: 'note', dir: 'ltr' }, n)),
          known ? h('a', { class: 'btn small', href: '#/contacts/' + encodeURIComponent(known.id), 'data-id': 'messages.card-open' }, 'In Contacts: ' + store.displayName(known))
            : h('button', { class: 'btn small', type: 'button', 'data-id': 'messages.add-card', onClick: () => addShadchan({ name: card.name, phone: card.numbers[0] || '', msgId: m.id }) }, 'Add shadchan')));
      }
    }
    if (m.type === 'location' && m.location) {
      const l = m.location;
      kids.push(h('div', { class: 'wa-text', dir: 'auto' }, ['Location', l.name, l.address].filter(Boolean).join(': ')));
      if (l.lat != null) kids.push(h('a', { class: 'linkish', href: `geo:${l.lat},${l.lng}`, 'data-id': 'messages.location' }, 'Open in maps'));
    }
    if (m.text) kids.push(h('div', { class: 'wa-text prewrap', dir: 'auto' }, m.type === 'template' ? h('span', { class: 'note' }, 'Template: ') : null, m.text));
    if (!kids.length) kids.push(h('div', { class: 'note' }, 'This kind of message cannot be shown here. Ask them to send it as text or a file.'));
    return h('div', { class: 'wa-body' }, kids);
  }

  function fileRow(m, what) {
    return h('div', { class: 'wa-file' }, ico('file'),
      h('span', { class: 'row-main' }, h('span', { class: 'row-title', dir: 'auto' }, (m.media && m.media.name) || what || 'File'), h('span', { class: 'row-sub' }, [what, size(m.media && m.media.size)].filter(Boolean).join(' · '))),
      h('button', { class: 'btn small', type: 'button', 'data-id': 'messages.open-file', onClick: () => openFile(m) }, 'Open'));
  }

  async function openFile(m) {
    try {
      const url = await wa.mediaUrl(m);
      const a = h('a', { href: url, target: '_blank', rel: 'noopener', download: (m.media && m.media.name) || 'file' });
      // Only plain pictures and PDFs open here. Anything else is saved instead: a sent web page or SVG could run
      // code inside ZugDesk and read its records.
      if (m.media && /^(image\/(jpeg|png|webp|gif)|application\/pdf)$/i.test(m.media.mime)) a.removeAttribute('download');
      document.body.append(a); a.click(); a.remove();
    } catch (e) { toast(e && e.code && wa.MESSAGES[e.code] ? wa.MESSAGES[e.code] : 'The file could not be opened. Check the internet and try again.', 5000); }
  }

  // The label under a received message, and what can be done with it.
  function labelRow(m) {
    const row = h('div', { class: 'wa-label' },
      h('button', { class: 'chip wa-kind ' + m.kind, type: 'button', title: m.why || 'Tap to change', 'data-id': 'messages.kind', onClick: () => changeKind(m) }, kindLabel(m.kind)));
    if (m.kind === 'profile') {
      const src = m.filed && m.filed.sourceId ? sources.find(s => s.id === m.filed.sourceId) : null;
      if (src) row.append(h('a', { class: 'linkish', 'data-id': 'messages.idea-open',
        href: src.personId ? '#/people/' + encodeURIComponent(src.personId) : '#/people/new/from/' + encodeURIComponent(src.id) }, src.personId ? 'Added: open the idea' : 'Saved: finish adding'));
      else row.append(h('button', { class: 'linkish', type: 'button', 'data-id': 'messages.add-idea', onClick: () => addIdea(m) }, 'Add as idea'));
    }
    return row;
  }

  async function changeKind(m) {
    const pick = await sheet({ title: 'What is this message?', dataId: 'messages.kind-sheet',
      body: [h('p', { class: 'note' }, m.why ? 'ZugDesk guessed: ' + m.why + '. Your choice stays.' : 'Your choice stays.')],
      actions: KINDS.map(([id, label]) => ({ id, label, primary: id === m.kind })) });
    if (pick && KINDS.some(k => k[0] === pick) && pick !== m.kind) await wa.setKind(m.id, pick);
  }

  // Profile -> the original (text + file) is kept, then Add Person opens with it (Source = the sender).
  async function addIdea(m) {
    const sender = chat.contactId ? chat.name : [chat.senderName, chat.number].filter(Boolean).join(' · ');
    let file = null;
    if (m.media) {
      try {
        const blob = await wa.mediaBlob(m);
        file = { name: m.media.name || (m.type === 'image' ? 'Picture.jpg' : 'File'), type: blob.type || m.media.mime, size: blob.size, dataUrl: await readUrl(blob) };
      } catch { toast('The file could not be fetched. Check the internet and try again.', 5000); return; }
    }
    const text = m.text || '';
    const src = await store.sources.save({ personId: null, text, sender, senderContactId: chat.contactId || null, receivedAt: m.at, waMessageId: m.id });
    if (file) await store.attachments.save({ ...file, personId: null, contactId: null, sourceId: src.id });
    await wa.setFiled(m.id, { sourceId: src.id });
    navigate('/people/new/from/' + encodeURIComponent(src.id));
  }

  // ---------- the bottom: reply box, or the 24-hour panel ----------
  function paintFoot(force = false) {
    const key = [chat.windowOpen, wa.getConfig().on].join();
    if (key === footKey && !force) return paintWindowNote();
    footKey = key;
    foot.innerHTML = '';
    if (!wa.getConfig().on) { foot.append(h('p', { class: 'note' }, wa.MESSAGES.off)); return; }
    if (chat.windowOpen) foot.append(...composer());
    else foot.append(closedPanel());
  }
  let windowNote = null;
  function paintWindowNote() {
    if (windowNote) windowNote.textContent = chat.windowOpen ? `Free replies until ${when(chat.windowUntil)}${when(chat.windowUntil).includes(':') ? '' : ', ' + time(chat.windowUntil)} (24 hours after their last message).` : '';
  }

  function composer() {
    let file = null;
    const text = h('textarea', { class: 'input wa-input', rows: 1, dir: 'auto', placeholder: 'Message', 'data-id': 'messages.reply-text',
      onInput: (e) => { drafts.set(chatId, e.target.value); grow(e.target); } }, drafts.get(chatId) || '');
    const chosen = h('div', { class: 'wa-chosen', hidden: true });
    const picker = h('input', { type: 'file', hidden: true, 'data-id': 'messages.attach-file', onChange: (e) => {
      const f = e.target.files[0]; e.target.value = '';
      if (!f) return;
      if (f.size > MAX_FILE) { toast('This file is too big (over 16 MB).', 5000); return; }
      file = f; showFile();
    } });
    function showFile() {
      chosen.innerHTML = ''; chosen.hidden = !file;
      if (file) chosen.append(ico('file'), h('span', { dir: 'auto' }, `${file.name} · ${size(file.size)}`),
        h('button', { class: 'linkish', type: 'button', 'data-id': 'messages.attach-remove', onClick: () => { file = null; showFile(); } }, 'Remove'));
    }
    const sendBtn = h('button', { class: 'btn primary wa-send', type: 'button', 'aria-label': 'Send', title: 'Send', 'data-id': 'messages.send', html: icon('send'), onClick: async () => {
      if (!text.value.trim() && !file) return;
      sendBtn.disabled = true;
      const r = await wa.send(chatId, { text: text.value, file });
      sendBtn.disabled = false;
      if (!r.ok) { toast(r.text, 6000); return; }
      text.value = ''; drafts.delete(chatId); grow(text); file = null; showFile();
      r.done.then(x => { if (x && x.ok === false && x.text && navigator.onLine !== false) toast(x.text, 5000); });
    } });
    windowNote = h('p', { class: 'note wa-window', 'data-id': 'messages.window-note' });
    paintWindowNote();
    setTimeout(() => grow(text), 0);
    return [windowNote, chosen, h('div', { class: 'wa-compose' },
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Attach a file', title: 'Attach a file', 'data-id': 'messages.attach', html: icon('clip'), onClick: () => picker.click() }),
      text, sendBtn, picker)];
  }

  function closedPanel() {
    windowNote = null;
    const digits = (chat.number || '').replace(/\D/g, '');
    const smsText = 'Hello, this is about shidduchim. Please send me a WhatsApp message on this number, then I can answer you there. Thank you!';
    return h('div', { class: 'wa-closed', 'data-id': 'messages.closed' },
      h('p', {}, chat.lastInAt ? 'More than 24 hours since their last message, so a normal reply cannot be sent.' : 'They have not written to you yet, so a normal message cannot be sent.'),
      h('p', { class: 'note' }, 'Free: send a text message (SMS) asking them to WhatsApp you. When they do, you can reply free for 24 hours.'),
      h('div', { class: 'btn-row' },
        digits ? h('a', { class: 'btn primary', href: `sms:${digits}?body=${encodeURIComponent(smsText)}`, 'data-id': 'messages.sms' }, 'Send SMS: please WhatsApp me')
          : h('p', { class: 'note' }, 'This person hides their number, so an SMS is not possible.'),
        h('button', { class: 'btn', type: 'button', 'data-id': 'messages.template', onClick: sendTemplate }, `Send a template (${TEMPLATE_COST})`)));
  }

  async function sendTemplate() {
    let pick = TEMPLATES[0].name;
    const body = h('div', {},
      h('p', {}, `A template costs ${TEMPLATE_COST}, paid to Meta from the card you gave them. Only send one when the free SMS is not enough.`),
      h('div', { class: 'radio-list', 'data-id': 'messages.template-choice' }, TEMPLATES.map(t => h('label', {},
        h('input', { type: 'radio', name: 'wa-tpl', value: t.name, checked: t.name === pick || null, onChange: () => { pick = t.name; } }),
        h('span', { dir: 'auto' }, t.text, h('small', {}, t.note))))),
      h('p', { class: 'note' }, 'Your own templates (approved by Meta) come in a later stage.'));
    const res = await sheet({ title: 'Send a paid template?', dataId: 'messages.template-sheet', body,
      actions: [{ id: 'send', label: `Send (${TEMPLATE_COST})`, primary: true }] });
    if (res !== 'send') return;
    const t = TEMPLATES.find(x => x.name === pick);
    const r = await wa.send(chatId, { template: { name: t.name, lang: t.lang, params: [], text: t.text } });
    if (!r.ok) toast(r.text, 6000); else toast('Template sent. When they answer, you can reply free for 24 hours.', 5000);
  }

  function paintStatus() { status.innerHTML = ''; const s = statusLine(); if (s && !s.matches('[data-id="messages.off"]')) status.append(s); }

  paintHead(); paintThread(); paintFoot(true); paintStatus();
  wa.markRead(chatId);
  return async ({ statusOnly } = {}) => {
    if (statusOnly) { paintStatus(); return paintFoot(); }
    await load();
    if (!live() || !chat) return;
    paintHead(); paintThread(); paintFoot(); paintStatus();
    if (document.visibilityState === 'visible') wa.markRead(chatId);
  };
}

async function addShadchan({ name = '', phone = '', msgId = null }) {
  const form = await import('./contact-form.js');
  form.presetNew({ name, phone, onSaved: msgId ? (contactId) => wa.setFiled(msgId, { contactId }) : null });
  navigate('/contacts/new');
}

function grow(el) { el.style.height = 'auto'; el.style.height = Math.min(el.scrollHeight + 2, 160) + 'px'; }
const readUrl = (blob) => new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = () => reject(r.error); r.readAsDataURL(blob); });
