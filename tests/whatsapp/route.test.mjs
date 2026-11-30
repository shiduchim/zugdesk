// Fixture tests for the routing rules (app/js/wa-route.js). Everything here is invented. Run: node --test "tests/whatsapp/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { route, looksLikeProfile, profileSigns, parseVcard, contactCards, profileFields, plainNumber, metaNumber } from '../../app/js/wa-route.js';

const text = (t) => ({ type: 'text', text: t });
const PLUS = String.fromCharCode(43);

const PROFILES = {
  'English, labelled': `Name: Moshe Katz\nAge: 24\nHeight: 5'10"\nYeshiva: learning in Lakewood\nLooking for: a warm, serious girl\nReferences: Rabbi A. Stein 00972500000001`,
  'English, one paragraph': `Moshe Katz, 24, is a wonderful boy from Monsey. He is 5'10 and learning in the Mir. Looking for someone kind and down to earth.`,
  'Hebrew, labelled': `שם: שרה לוי\nגיל: 22\nגובה: 1.63\nסמינר: בית יעקב ירושלים\nעיר: בני ברק\nמחפשת: בן תורה רציני`,
  'Hebrew, one paragraph': `שרה לוי, בת 22, גרה בירושלים. למדה בסמינר הישן, עובדת בהוראה ומחפשת בחור רציני שלומד בישיבה.`,
  'Hebrew with direction marks and bold': `‏*שם:* דוד כהן\n‏*גיל:* 25\n‏*ישיבה:* חברון\n‏*מוצא:* ספרדי`,
  'Mixed: a few chat words, then the profile': `Hi Mrs Gold, here is the boy I told you about:\n\nYosef Stern\nAge 23\nLearns in Ner Yisroel\nFamily: father is a rebbi, 6 siblings\nLooking for a girl who wants a kollel life`,
  'Resume wording': `Shidduch resume\nFull name - Rivka Blum\nDOB - 3 Nissan 5763\nSeminary - BJJ\nHometown - Baltimore`,
};
const CHATS = {
  'Plain hello': `Hi, did you get my message from yesterday?`,
  'Short yes': `Yes`,
  'Asking about someone': `Is your son still looking for a girl from seminary? I may have an idea`,
  'Arranging a time': `Can we speak on Tuesday at 8? I will call you after the wedding`,
  'Hebrew chat': `שלום, האם הבן שלך עדיין מחפש? יש לי רעיון מישיבת פוניבז`,
  'Hebrew thanks': `תודה רבה! נדבר מחר בערב בעזרת השם`,
  'A date, not an age': `We met on November 24 and it went well. See you on Monday.`,
  'A price': `The hall costs 25 shekel per person, call me`,
  'Empty': ``,
};

for (const [name, t] of Object.entries(PROFILES)) test('profile text: ' + name, () => {
  assert.equal(route(text(t)).kind, 'profile', JSON.stringify(profileSigns(t)));
  assert.match(route(text(t)).why, /^Reads like a profile: /);
});
for (const [name, t] of Object.entries(CHATS)) test('chat text: ' + name, () => {
  assert.equal(route(text(t)).kind, 'chat', JSON.stringify(profileSigns(t)));
  assert.equal(looksLikeProfile(t), false);
});

test('files and pictures are profiles; voice, video and stickers are chat', () => {
  assert.deepEqual(route({ type: 'document', text: '', media: { mime: 'application/pdf', name: 'Moshe Katz resume.pdf' } }), { kind: 'profile', why: 'File' });
  assert.deepEqual(route({ type: 'image', text: '', media: { mime: 'image/jpeg', name: '' } }), { kind: 'profile', why: 'Picture' });
  for (const type of ['audio', 'video', 'sticker', 'reaction', 'location', 'other']) assert.equal(route({ type, text: '' }).kind, 'chat', type);
});

test('contact cards: Meta card, .vcf file, vCard text', () => {
  const card = { type: 'contacts', contacts: [{ name: 'Mrs. Chana Gold', org: '', phones: [{ number: '972501110001', type: 'CELL' }] }] };
  assert.equal(route(card).kind, 'contact');
  assert.deepEqual(contactCards(card), [{ name: 'Mrs. Chana Gold', numbers: ['00972501110001'] }]);
  assert.equal(route({ type: 'document', media: { mime: 'text/x-vcard', name: 'Chana Gold.vcf' } }).kind, 'contact');
  assert.equal(route({ type: 'document', media: { mime: 'application/octet-stream', name: 'contact.VCF' } }).kind, 'contact');
  const vcf = `BEGIN:VCARD\r\nVERSION:3.0\r\nN:Gold;Chana;;Mrs.;\r\nFN:Mrs. Chana Gold\r\nitem1.TEL;type=CELL;waid=972501110001:${PLUS}972 50-111-0001\r\nTEL;TYPE=HOME:02-555-0100\r\nEND:VCARD`;
  assert.equal(route(text(vcf)).kind, 'contact');
  assert.deepEqual(parseVcard(vcf), [{ name: 'Mrs. Chana Gold', numbers: ['00972501110001', '025550100'] }]);
  assert.deepEqual(parseVcard(`BEGIN:VCARD\nN:Stern;Yosef\nTEL:${PLUS}1 732 555 0100\nEND:VCARD\nBEGIN:VCARD\nFN:Second One\nEND:VCARD`), [{ name: 'Yosef Stern', numbers: ['0017325550100'] }, { name: 'Second One', numbers: [] }]);
  assert.equal(route({ type: 'contacts', contacts: [] }).kind, 'chat');
});

test('numbers never carry a plus sign', () => {
  assert.equal(plainNumber(PLUS + '972 50-123 4567'), '00972501234567');
  assert.equal(plainNumber('050-1234567'), '0501234567');
  assert.equal(metaNumber('972501234567'), '00972501234567');
  assert.equal(metaNumber(''), '');
});

test('first guess of name and age', () => {
  assert.deepEqual(profileFields(PROFILES['English, labelled']), { name: 'Moshe Katz', age: 24 });
  assert.deepEqual(profileFields(PROFILES['English, one paragraph']), { name: 'Moshe Katz', age: 24 });
  assert.deepEqual(profileFields(PROFILES['Hebrew, labelled']), { name: 'שרה לוי', age: 22 });
  assert.deepEqual(profileFields(PROFILES['Hebrew, one paragraph']), { name: 'שרה לוי', age: 22 });
  assert.deepEqual(profileFields('nothing here'), { name: '', age: null });
});
