// Settings → WhatsApp (stage O2, Single Mode): every part has its own switch, all off by default.
// Off = no request outside the app's own address. The work itself is in js/wa.js.
// Full guides for the owner: spec/whatsapp/setup.md (Google) and spec/whatsapp/meta-setup.md (Meta).
import * as wa from '../js/wa.js';
import * as store from '../js/store.js';
import { h, toast, confirmDialog } from '../js/ui.js';

let stops = [];
export function cleanup() { stops.forEach(f => f && f()); stops = []; }

const STEPS = [
  'On a computer: make your Google project with a 1 dollar alert, the database, the file place and the function (guide part 1, “Google”). Copy the function’s address (ends in .run.app).',
  'Paste the address below. Tap “Copy key” and put the key into the function’s settings as APP_KEY.',
  'At Meta: make the app and get the free test number (guide part 2, “Meta”). Put Meta’s three values into the function’s settings.',
  'At Meta: set the webhook to your address followed by /webhook, and tick “messages”.',
  'Here: “Test the connection”. When it says Connected, switch on WhatsApp.',
  'From your own phone, send “Hello” to the test number. It shows in Messages. Or send a test message below.',
];

const at = (iso) => iso ? `${store.formatDate(iso)}, ${new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : '';

async function copyText(text, okMsg) {
  try { await navigator.clipboard.writeText(text); toast(okMsg, 5000); }
  catch {
    const ta = h('textarea', { class: 'clip-helper', readonly: true }, text);
    document.body.append(ta); ta.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch {}
    ta.remove();
    toast(ok ? okMsg : 'Copying was blocked. Try again, or use a computer.', 5000);
  }
}

export function waSection(fold, toggle) {
  if (!wa.AVAILABLE) return null;
  cleanup();
  const c = wa.getConfig();
  const statusLine = h('p', { class: 'note', 'data-id': 'settings.wa-status', role: 'status' });
  const errorLine = h('p', { class: 'note online-error', 'data-id': 'settings.wa-error' });
  const testLine = h('p', { class: 'note', 'data-id': 'settings.wa-test-result', role: 'status' });

  const address = h('input', { class: 'input', type: 'url', inputmode: 'url', autocomplete: 'off', spellcheck: 'false', dir: 'ltr',
    placeholder: 'https://zugdesk-whatsapp-….run.app', value: c.address || '', 'data-id': 'settings.wa-address',
    onChange: (e) => saveAddress(e.target.value), onBlur: (e) => saveAddress(e.target.value) });
  function saveAddress(v) {
    const a = wa.cleanAddress(v);
    if (a === wa.getConfig().address) return;
    wa.setConfig({ address: a, cursor: 0, error: a && !wa.addressLooksRight(a) ? 'Not a function address. It starts with https:// and ends with .run.app.' : '' });
  }

  const onSwitch = toggle('settings.wa-on', 'WhatsApp', 'Get and answer WhatsApp messages in ZugDesk (Messages). Off: nothing is sent or fetched.', c.on, async (v) => {
    saveAddress(address.value);
    if (v && !wa.addressLooksRight(wa.getConfig().address)) {
      toast('Paste the function address first (steps below).', 5000);
      onSwitch.querySelector('input').checked = false; return;
    }
    wa.setConfig({ on: v, error: '' });
    if (v) {
      const r = await wa.round();
      toast(r && r.ok ? (r.changed ? `WhatsApp on: ${r.changed} messages came in` : 'WhatsApp on') : (r && r.text) || 'WhatsApp on', 5000);
    } else toast('WhatsApp off');
  });

  const tabSwitch = toggle('settings.wa-tab', 'Show Messages in the bottom bar', 'Next to Home. My Profile stays too.', c.tab !== false, (v) => {
    wa.setConfig({ tab: v }); toast(v ? 'Messages is in the bottom bar' : 'Messages taken out of the bottom bar. Open it here: Settings → WhatsApp → Open Messages.', 5000);
  });
  const ticksSwitch = toggle('settings.wa-read-ticks', 'Blue ticks', 'When you open a chat, the sender sees that you read it.', c.readTicks, (v) => {
    wa.setConfig({ readTicks: v }); toast(v ? 'Blue ticks on' : 'Blue ticks off');
  });

  const testBtn = h('button', { class: 'btn', type: 'button', 'data-id': 'settings.wa-test-btn', onClick: async () => {
    saveAddress(address.value);
    testLine.textContent = 'Testing…'; testBtn.disabled = true;
    const r = await wa.testConnection();
    testBtn.disabled = false;
    testLine.textContent = r.text;
    testLine.classList.toggle('online-error', !r.ok);
  } }, 'Test the connection');

  const keyBtns = h('div', { class: 'btn-row' },
    h('button', { class: 'btn', type: 'button', 'data-id': 'settings.wa-copy-key', onClick: () => copyText(wa.ensureKey(), 'Key copied. Paste it into the function settings as APP_KEY.') }, 'Copy key'),
    h('button', { class: 'btn', type: 'button', 'data-id': 'settings.wa-new-key', onClick: async () => {
      if (!(await confirmDialog({ title: 'Make a new key?', text: 'The old key stops working. You then copy the new key into the function settings (APP_KEY) again. Messages stay.', ok: 'Make a new key', dataId: 'settings.wa-new-key-dialog' }))) return;
      wa.newKey(); copyText(wa.getConfig().key, 'New key copied. Paste it into the function settings as APP_KEY, then Deploy.');
    } }, 'Make a new key'));

  // The computer and the phone must hold the same key: made on one, pasted on the other.
  const otherKey = h('input', { class: 'input', type: 'password', autocomplete: 'off', spellcheck: 'false', dir: 'ltr', placeholder: 'Paste the key here', 'data-id': 'settings.wa-other-key' });
  const useKeyBtn = h('button', { class: 'btn', type: 'button', 'data-id': 'settings.wa-use-key', onClick: () => {
    if (!wa.useKey(otherKey.value)) { toast('This is not a ZugDesk key. On the other device: Settings → WhatsApp → Connection → Copy key.', 6000); return; }
    otherKey.value = ''; toast('Key saved. Now tap Test the connection.', 5000);
  } }, 'Use this key');

  // A test message: Meta's ready-made "hello_world" (the only message allowed before the person writes first).
  const number = h('input', { class: 'input', type: 'tel', inputmode: 'tel', dir: 'ltr', placeholder: '00972…', 'data-id': 'settings.wa-test-number' });
  const sendTest = h('button', { class: 'btn', type: 'button', 'data-id': 'settings.wa-test-send', onClick: async () => {
    if (!wa.getConfig().on) { toast('Switch on WhatsApp first.', 4000); return; }
    const chatId = wa.chatIdForNumber(number.value);
    if (!chatId) { toast(wa.MESSAGES.number, 5000); return; }
    sendTest.disabled = true;
    const r = await wa.send(chatId, { template: { name: 'hello_world', lang: 'en_US', params: [], text: 'Hello World (test message)' } });
    const done = r.ok ? await r.done : null;
    sendTest.disabled = false;
    if (!r.ok) { toast(r.text, 6000); return; }
    const m = await store.waMessages.get(r.message.id);
    if (m && m.status === 'failed') toast('Not sent: ' + ((m.error && (m.error.detail || m.error.title)) || 'WhatsApp refused it') + '. With the test number, the phone must be on Meta’s “To” list.', 8000);
    else if (done && done.ok === false) toast(done.text, 6000);
    else toast('Test message sent. It shows in Messages.', 5000);
  } }, 'Send test message');

  function paint() {
    const s = wa.status();
    onSwitch.querySelector('input').checked = !!s.on;
    statusLine.textContent = !s.on ? (s.address ? 'Off.' : 'Off. Not set up yet.')
      : s.busy ? 'Checking…' : s.lastAt ? `On. Last checked ${at(s.lastAt)}.` : 'On.';
    errorLine.textContent = s.on ? s.error || '' : '';
    errorLine.hidden = !errorLine.textContent;
  }
  stops.push(wa.onStatus(paint));
  paint();

  return fold('WhatsApp', 'settings.whatsapp',
    onSwitch, statusLine, errorLine,
    h('div', { class: 'btn-row' }, h('a', { class: 'btn', href: '#/messages', 'data-id': 'settings.wa-open' }, 'Open Messages')),
    tabSwitch, ticksSwitch,
    h('details', { class: 'claude-text', 'data-id': 'settings.wa-connection' }, h('summary', {}, 'Connection'),
      h('label', { class: 'field' }, h('span', { class: 'note' }, 'Function address'), address),
      h('p', { class: 'note' }, 'The key lets only this app use your function. Never send it in a chat or an email.'),
      keyBtns,
      h('label', { class: 'field' }, h('span', { class: 'note' }, 'Already set up on another device? Paste its key'), otherKey),
      h('div', { class: 'btn-row' }, useKeyBtn),
      h('div', { class: 'btn-row' }, testBtn), testLine),
    h('details', { class: 'claude-text', 'data-id': 'settings.wa-test-msg' }, h('summary', {}, 'Send a test message'),
      h('p', { class: 'note' }, 'Sends Meta’s ready-made “Hello World” message. From the free test number it costs nothing; the number must be on Meta’s “To” list (up to 5 numbers).'),
      h('label', { class: 'field' }, h('span', { class: 'note' }, 'Number, with 00 and the country code'), number),
      h('div', { class: 'btn-row' }, sendTest)),
    h('details', { class: 'claude-text', 'data-id': 'settings.wa-steps' }, h('summary', {}, 'How to set it up'),
      h('p', { class: 'note' }, 'Once, on a computer, about an hour. The full step-by-step guides are in the ZugDesk project: spec/whatsapp/setup.md (Google) and spec/whatsapp/meta-setup.md (Meta). Ask Claude to show them to you.'),
      h('ol', { class: 'online-steps' }, STEPS.map(s => h('li', {}, s))),
      h('p', { class: 'note' }, 'Cost: getting messages is free, and so are your first 1,000 answers each month (within 24 hours of their message). After 24 hours, ZugDesk first offers a free SMS; a template costs about 4 cents and always asks first.')));
}
