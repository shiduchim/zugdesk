// The owner's WhatsApp from a Claude chat: list, show, file, send, delete. Talks to the owner's own function.
// Rules (when to ask the owner first) and set-up: spec/whatsapp/plan.md, "The owner's WhatsApp from a Claude chat".
//   node tools/wa.mjs list
//   node tools/wa.mjs show 00972501234567
//   node tools/wa.mjs file <message id> <save as>
//   node tools/wa.mjs send 00972501234567 "text" --yes
//   node tools/wa.mjs delete [--chat number] [--before 2026-01-31] [--id message-id] --yes
// Without --yes, send and delete only show what they would do.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

// Node's fetch uses the session's proxy (which adds the key) only when asked to at start.
if (process.env.HTTPS_PROXY && process.env.NODE_USE_ENV_PROXY === undefined) {
  process.exit(spawnSync(process.execPath, process.argv.slice(1), { stdio: 'inherit', env: { ...process.env, NODE_USE_ENV_PROXY: '1' } }).status ?? 1);
}
const address = String(process.env.WA_ADDRESS || '').replace(/\/+$/, '');
const KEY = process.env.WA_KEY || 'added-by-the-proxy'; // WA_KEY: tests only
const WINDOW = 24 * 3600000 - 2 * 60000;
const stop = (text) => { console.error(text); process.exit(1); };

const args = process.argv.slice(2);
const cmd = args.shift();
const opt = {}, rest = [];
while (args.length) {
  const a = args.shift();
  if (a === '--yes') opt.yes = true;
  else if (['--chat', '--before', '--id'].includes(a)) { opt[a.slice(2)] = args.shift() || stop(a + ' needs a value.'); }
  else if (a.startsWith('--')) stop('Unknown option ' + a);
  else rest.push(a);
}
async function call(path, json) {
  if (!address) stop('Set WA_ADDRESS to the function address first.');
  let r;
  try { r = await fetch(address + path, { method: json ? 'POST' : 'GET', headers: { 'X-ZugDesk-Key': KEY, ...(json ? { 'Content-Type': 'application/json' } : {}) }, body: json && JSON.stringify(json), signal: AbortSignal.timeout(60000) }); }
  catch (e) { stop('The function could not be reached: ' + ((e.cause && e.cause.code) || e.message)); }
  return r;
}
async function api(path, json) {
  const r = await call(path, json);
  const out = await r.json().catch(() => null);
  if (!out || !out.ok) stop(`The function answered ${r.status}: ${(out && [out.error, out.detail].filter(Boolean).join(' ')) || 'no reason given'}`);
  return out;
}
async function everything() {
  const all = new Map();
  for (let cursor = 0; ;) {
    const r = await api(`/api/since?cursor=${cursor}&limit=500`);
    for (const m of r.items) all.set(m.id, m);
    cursor = r.cursor;
    if (!r.more) break;
  }
  return [...all.values()].filter((m) => !m.deleted).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.seq - b.seq));
}
const chatOf = (s) => String(s || '').startsWith('u:') ? String(s) : String(s || '').replace(/\D/g, '').replace(/^00/, '') || stop('Which number? For example 00972501234567.');
const shown = (chat) => chat.startsWith('u:') ? chat : '00' + chat;
const when = (iso) => new Date(iso).toLocaleString('sv-SE', { timeZone: 'Asia/Jerusalem' }).slice(0, 16);
const words = (m) => [m.media ? `[${m.type}${m.media.name ? ': ' + m.media.name : ''}]` : '', m.contacts ? '[contact card: ' + m.contacts.map((c) => [c.name, ...c.phones.map((p) => '00' + p.number)].join(' ')).join('; ') + ']' : '', m.reaction ? `[reaction ${m.reaction.emoji || 'removed'}]` : '', m.template ? `[template ${m.template.name}]` : '', m.text].filter(Boolean).join(' ') || `[${m.sub || m.type}]`;
const nameOf = (list) => ([...list].reverse().find((m) => m.dir === 'in' && m.name) || {}).name || 'No name';
const freeUntil = (list) => { const last = list.filter((m) => m.dir === 'in').at(-1); return last ? new Date(last.at).getTime() + WINDOW : 0; };
const line = (m) => `${when(m.at)}  ${m.dir === 'in' ? 'THEM' : 'ME  '}  ${words(m)}${m.dir === 'out' ? `  (${m.status}${m.error ? ': ' + (m.error.detail || m.error.title) : ''})` : ''}  {${m.id}}`;

if (cmd === 'list') {
  const chats = new Map();
  for (const m of await everything()) chats.set(m.chat, [...(chats.get(m.chat) || []), m]);
  if (!chats.size) console.log('No messages.');
  for (const [chat, list] of [...chats].sort((a, b) => (a[1].at(-1).at < b[1].at(-1).at ? 1 : -1))) {
    const last = list.filter((m) => m.type !== 'reaction').at(-1) || list.at(-1), until = freeUntil(list);
    console.log(`${nameOf(list)} · ${shown(chat)} · ${list.length} messages · ${last.dir === 'in' ? 'waiting for an answer' : 'answered'} · ${until > Date.now() ? 'can answer until ' + when(until) : 'closed (over 24 hours)'}\n    ${when(last.at)} ${words(last).replace(/\s+/g, ' ').slice(0, 160)}`);
  }
} else if (cmd === 'show') {
  const chat = chatOf(rest[0]), list = (await everything()).filter((m) => m.chat === chat);
  if (!list.length) stop('No messages with ' + shown(chat) + '.');
  console.log(`${nameOf(list)} · ${shown(chat)}\n` + list.map(line).join('\n'));
} else if (cmd === 'file') {
  if (rest.length !== 2) stop('file <message id> <save as>');
  const r = await call('/api/media?id=' + encodeURIComponent(rest[0]));
  if (!r.ok) stop('The file could not be fetched (' + r.status + ').');
  fs.writeFileSync(rest[1], Buffer.from(await r.arrayBuffer()), { flag: 'wx' });
  console.log('Saved ' + rest[1]);
} else if (cmd === 'send') {
  const chat = chatOf(rest[0]), text = String(rest[1] || '').trim();
  if (!text || rest.length !== 2) stop('send <number> "text"');
  if (text.length > 4096) stop('Too long for WhatsApp (over 4,096 letters).');
  const list = (await everything()).filter((m) => m.chat === chat);
  if (freeUntil(list) <= Date.now()) stop(`Cannot send: ${shown(chat)} has not written in the last 24 hours.`);
  console.log(`To ${nameOf(list)} · ${shown(chat)}:\n${text}\n`);
  if (!opt.yes) console.log('NOT SENT. After the owner says yes, run it again with --yes.');
  else {
    const { item } = await api('/api/send', { id: 'wam_' + crypto.randomBytes(12).toString('hex'), to: chat, type: 'text', text, at: new Date().toISOString() });
    if (!item || item.status === 'failed') stop('Not sent: ' + ((item && item.error && (item.error.detail || item.error.title)) || 'no reason given'));
    console.log('Sent. {' + item.id + '}');
  }
} else if (cmd === 'delete') {
  if (!opt.chat && !opt.before && !opt.id) stop('Say what to delete: --chat, --before or --id.');
  if (opt.before && !/^\d{4}-\d\d-\d\d$/.test(opt.before)) stop('--before needs a date like 2026-01-31.');
  const chat = opt.chat && chatOf(opt.chat);
  const list = (await everything()).filter((m) => (!chat || m.chat === chat) && (!opt.before || when(m.at).slice(0, 10) < opt.before) && (!opt.id || m.id === opt.id));
  if (!list.length) { console.log('Nothing to delete.'); process.exit(0); }
  const by = new Map();
  for (const m of list) by.set(m.chat, [...(by.get(m.chat) || []), m]);
  console.log(`${list.length} message${list.length === 1 ? '' : 's'}, ${when(list[0].at)} to ${when(list.at(-1).at)}:`);
  for (const [c, l] of by) console.log(`  ${nameOf(l)} · ${shown(c)} · ${l.length}, with ${l.filter((m) => m.media).length} files`);
  if (!opt.yes) console.log('NOT DELETED. This cannot be undone. After the owner says yes, run it again with --yes.');
  else {
    let done = 0;
    for (let i = 0; i < list.length; i += 25) done += (await api('/api/delete', { ids: list.slice(i, i + 25).map((m) => m.id) })).done;
    console.log(`Deleted ${done}.`);
  }
} else stop('Use: list | show | file | send | delete (see the top of tools/wa.mjs)');
