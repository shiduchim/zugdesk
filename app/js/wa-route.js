// WhatsApp routing (F3): what kind of thing a received message is. Simple rules, offline, no AI, no imports.
//   'contact'  a shared contact card                                  -> "Add shadchan"
//   'profile'  a file, a picture, or text that reads like a profile   -> "Add as idea"
//   'chat'     everything else
// The label is only a suggestion the owner can change with one tap; this module never saves anything.
// Fixture tests: tests/whatsapp/route.test.mjs (run: node --test "tests/whatsapp/*.test.mjs").
export const KINDS = [['chat', 'Chat'], ['profile', 'Profile'], ['contact', 'Contact card']];
export const kindLabel = (k) => (KINDS.find(x => x[0] === k) || KINDS[0])[1];

// Direction marks, Hebrew points and WhatsApp's *bold* _italic_ signs are taken out before the rules look.
export const clean = (t) => String(t || '').replace(/־/g, '-').replace(/[‎‏‪-‮⁦-⁩֑-ׇ]/g, '').replace(/[*_~`]/g, '').replace(/：/g, ':');

const SEP = '\\s*[:\\-–]';                     // "Label:" "Label -" "Label –"
const LINE = '(?:^|\\n)\\s*';                       // at the start of a line
const he = (src, flags = '') => new RegExp('(?<![א-ת])[ובלמהשכ]{0,2}(?:' + src + ')', flags); // a Hebrew word, with or without ו ב ל מ ה ש כ in front

// One entry per sign. A text needs several different signs to count as a profile.
const SIGNS = [
  ['name', [new RegExp(LINE + '(?:full\\s+|first\\s+|last\\s+)?name' + SEP, 'i'), new RegExp(LINE + 'שם(?:\\s+מלא|\\s+פרטי|\\s+ה?משפחה)?' + SEP)]],
  ['age', [/\bage\s*[:\-–]?\s*\d{2}\b/i, /\b(?:1[7-9]|[2-5]\d)\s*(?:years?\s*old|y\.?o\b|yrs?\b)/i, he('גיל\\s*[:\\-–]?\\s*\\d{2}'), /(?<![א-ת])(?:בן|בת)\s+\d{2}(?!\d)/]],
  ['height', [/\bheight\b/i, /(?<![\d.])[4-6]\s?['’′]\s?(?:\d{1,2})?(?:\s?["”″])?(?![\dA-Za-z])/, /\b1[4-9]\d\s?cm\b/i, he('גובה')]],
  ['learning', [/\b(?:yeshiva[hs]?|yeshivos|kollel|seminary|mesivta|beis\s+medrash|bais\s+yaakov|beis\s+yaakov|beth\s+jacob|learn(?:s|ing|ed)\s+(?:in|at))\b/i, new RegExp(LINE + 'sem' + SEP, 'i'), he('ישיב[הת]|כולל|סמינר|בית יעקב|מדרשה|אולפנ[הא]|לומדת?\\s+ב')]],
  ['looking', [/\blooking\s+for\b/i, /\bseeking\b/i, he('מחפשת?|מעוניי?ן\\s+ב|מעוניי?נת\\s+ב')]],
  ['place', [new RegExp(LINE + '(?:city|location|lives?\\s+in|living\\s+in|from|address|hometown)' + SEP, 'i'), new RegExp(LINE + '(?:עיר|מגורים|מקום מגורים|כתובת)' + SEP), /(?<![א-ת])גרה?\s+ב/]],
  ['born', [/\b(?:born|d\.?o\.?b\.?|date\s+of\s+birth|birthday)\b/i, he('נולדה?|תאריך\\s+לידה|ילידת?')]],
  ['resume', [/\b(?:resum[eé]|résumé|shidduch\s+(?:profile|info|resume)|profile|biodata)\b/i, he('רזומה|פרופיל|קורות\\s+חיים')]],
  ['family', [new RegExp(LINE + '(?:father|mother|parents|siblings|family|references?|occupation|profession|background|hashkafa|education|schools?)' + SEP, 'i'), new RegExp(LINE + '(?:אב|אבא|אם|אמא|הורים|אחים|משפחה|ממליצים|בירורים|עיסוק|מקצוע|רקע|השקפה|עדה|מוצא)' + SEP)]],
  // "Moshe Cohen, 24" / "שרה לוי, 22": a name with an age right after it
  ['nameAge', [/(?:^|[\n.!?]\s*)[\p{Lu}א-ת][\p{L}'’]+(?:\s+[\p{L}'’]+){1,2},?\s+(?:(?:בן|בת|aged?)\s+)?(?:1[7-9]|[2-5]\d)(?![\d:%.]|\s*(?:am|pm|min|nis|shekel)\b)/u]],
];
const SIGN_WORDS = { name: 'name', age: 'age', height: 'height', learning: 'yeshiva or seminary', looking: 'looking for', place: 'city', born: 'born', resume: 'resume', family: 'family', nameAge: 'name and age' };
const LABEL_LINE = /^\s*[\p{L}][\p{L}\s'’.()/]{1,28}\s*[:\-–]\s*\S/u;

// The signs found in a text, and how many lines look like "Label: value".
export function profileSigns(text) {
  const t = clean(text);
  const signs = SIGNS.filter(([, tests]) => tests.some(re => re.test(t))).map(([name]) => name);
  const labels = t.split('\n').filter(l => LABEL_LINE.test(l)).length;
  return { signs, labels };
}
export function looksLikeProfile(text) {
  const t = clean(text).trim();
  if (t.length < 30) return false;
  const { signs, labels } = profileSigns(t);
  return signs.length >= 3 || (signs.length >= 2 && labels >= 3);
}

const isVcardFile = (m) => !!m && (/vcard/i.test(m.mime || '') || /\.vcf$/i.test(m.name || ''));

// msg: a message as the function sends it or as the app stores it ({ type, text, media, contacts }).
// Returns { kind, why }: `why` is a few plain words for the label ("File", "Reads like a profile: age, height, city").
export function route(msg) {
  const m = msg || {};
  const text = m.text || '';
  if (m.type === 'contacts' && m.contacts && m.contacts.length) return { kind: 'contact', why: 'Contact card' };
  if (/BEGIN:VCARD/i.test(text) || (m.type === 'document' && isVcardFile(m.media))) return { kind: 'contact', why: 'Contact card' };
  if (m.type === 'document') return { kind: 'profile', why: 'File' };
  if (m.type === 'image') return { kind: 'profile', why: 'Picture' };
  if ((m.type === 'text' || !m.type) && looksLikeProfile(text)) {
    return { kind: 'profile', why: 'Reads like a profile: ' + profileSigns(text).signs.map(s => SIGN_WORDS[s]).join(', ') };
  }
  return { kind: 'chat', why: '' };
}

// ---------- small readers for the forms the labels open ----------
// A phone number without a plus sign: "+972 50-123 4567" -> "00972501234567". A local number stays as typed (digits only).
export function plainNumber(n) {
  const s = String(n || '').trim();
  const d = s.replace(/\D/g, '');
  if (!d) return '';
  return s.startsWith(String.fromCharCode(43)) ? '00' + d : d;
}
// A number as Meta gives it (country code first, no zeros): "972501234567" -> "00972501234567".
export const metaNumber = (n) => { const d = String(n || '').replace(/\D/g, ''); return d ? '00' + d.replace(/^00/, '') : ''; };

// Text of a .vcf card (one or several) -> [{ name, numbers: [] }]
export function parseVcard(text) {
  const src = String(text || '').replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, ''); // long lines are folded: join them
  const out = [];
  for (const block of src.split(/BEGIN:VCARD/i).slice(1)) {
    const body = block.split(/END:VCARD/i)[0];
    let name = '', alt = '';
    const numbers = [];
    for (const line of body.split('\n')) {
      const i = line.indexOf(':');
      if (i < 0) continue;
      const key = line.slice(0, i).split(';')[0].replace(/^.*\./, '').toUpperCase(), val = line.slice(i + 1).trim();
      if (key === 'FN') name = val.replace(/\\([,;])/g, '$1');
      else if (key === 'N') alt = val.split(';').slice(0, 2).reverse().filter(Boolean).join(' ').replace(/\\([,;])/g, '$1');
      else if (key === 'TEL') { const n = plainNumber(val); if (n && !numbers.includes(n)) numbers.push(n); }
    }
    if (name || alt || numbers.length) out.push({ name: name || alt, numbers });
  }
  return out;
}
// The people on a contact-card message -> [{ name, numbers: [] }] (for "Add shadchan": name and number filled in).
export function contactCards(msg) {
  const m = msg || {};
  if (m.type === 'contacts' && Array.isArray(m.contacts)) {
    return m.contacts.map(c => ({ name: c.name || '', numbers: (c.phones || []).map(p => metaNumber(p.number)).filter(Boolean) }));
  }
  return parseVcard(m.text || '');
}
// First guess of name and age from a profile text (for "Add as idea"; the owner checks the form).
export function profileFields(text) {
  const t = clean(text);
  const nm = t.match(new RegExp(LINE + '(?:(?:full\\s+)?name|שם(?:\\s+מלא)?)' + SEP + '\\s*([^\\n]{2,60})', 'i'));
  const na = t.match(/(?:^|[\n.!?]\s*)([\p{Lu}א-ת][\p{L}'’]+(?:\s+[\p{L}'’]+){1,2}),?\s+(?:(?:בן|בת|aged?)\s+)?((?:1[7-9]|[2-5]\d))(?![\d:%.])/u);
  const ag = t.match(/\bage\s*[:\-–]?\s*(\d{2})\b/i) || t.match(/(?<![א-ת])[ובל]?גיל\s*[:\-–]?\s*(\d{2})/) || t.match(/(?<![א-ת])(?:בן|בת)\s+(\d{2})(?!\d)/) || t.match(/\b((?:1[7-9]|[2-5]\d))\s*(?:years?\s*old|y\.?o\b)/i);
  return { name: (nm ? nm[1] : na ? na[1] : '').trim(), age: ag ? Number(ag[1]) : na ? Number(na[2]) : null };
}
