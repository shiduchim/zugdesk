# WhatsApp inside ZugDesk: plan (owner decided 30 Nov 2026)

Read this file only, plus the code files a step names. Do not read source/, other spec files or the old research.

## Owner's decisions
- All WhatsApp for the owner's shidduch number goes through ZugDesk: messages arrive in ZugDesk, the owner replies in ZugDesk.
- Route: **Meta WhatsApp Cloud API directly** (no partner, no coexistence). The number is used only for shidduchim, so it leaves the WhatsApp phone app (stage W4). Build and test on Meta's free **test number** first.
- Must stay free in normal use: incoming and replies within 24 h are free; a paid template (~4 c) only when the owner restarts a chat after 24 h. Always show the cost before a paid send. Offer the free "Send SMS: please WhatsApp me" button first.
- Phone: **Android**. Groups stay on a second number in the normal WhatsApp app (an API number cannot join groups); profiles from groups reach ZugDesk by Share (Android) or by forwarding to the ZugDesk number.
- Everything is under **Settings → WhatsApp**, every part with its own On/Off, all off by default. Off = no request outside the app's address (same rule as S8a).
- Bottom bar (owner decided 30 Nov 2026): Messages is a **6th place right after Home**; My Profile stays (needed to send the profile). Settings → WhatsApp → "Show Messages in the bottom bar" (on by default) can take it out.
- Single Mode first (like S8a). Shadchan Mode later.

## Architecture
```
Meta Cloud API ⇄ Google Cloud Run function (me-west1, owner's project) ⇄ ZugDesk (pull on open + every minute while open; web push)
                         │ Firestore (messages) + Cloud Storage (media)
                         └ profile files → Drive folder "ZugDesk WhatsApp profiles" → Claude → "ZugDesk inbox" (existing S8b path)
```
- Webhook must be Cloud Run, not Apps Script (Meta's GET verify does not follow Apps Script's 302 redirect; confirm quickly, do not spend long).
- Check `X-Hub-Signature-256` with the app secret. Meta token + app secret live only in the function's secrets: never in the app, the repo or the chat.
- App ⇄ function: random key made on the phone (as `ensureKey()` in `app/js/sync.js`), pasted into the function's settings. All app calls send it.
- Drive pitfall: a service account has no Drive storage quota. Let the owner's existing Apps Script (runs as the owner, already writes "ZugDesk inbox") copy profile files from the function into Drive, or pick another way that works; write down which.
- Phone numbers from Meta come as `9725…`: store as `009725…` (no plus signs anywhere visible).
- Function code lives in `app/whatsapp/` (deployed by the owner from the Cloud console with copy-paste, like the .gs script) or `server/whatsapp/` if better; no npm build in `app/`.

## Routing (owner: "the system must quickly route profiles and shadchanim to the right section")
Each incoming message gets one kind, shown as a small label the owner can change with one tap. Nothing is saved to Contacts or Ideas without a tap.
1. **Shared contact card** (Meta type `contacts`) → "Add shadchan" → Contacts form, name and number filled in.
2. **Profile**: a document or image, or text with profile signs (name + age, height, yeshiva/seminary, "looking for", city, born, resume; English and Hebrew) → "Add as idea" → Add Person with original text + file attached, Source = the sender (Single: Ideas). Also copied to the Drive folder for Claude.
3. **Chat**: everything else.
- Sender: known contact (match by number) → their chat; unknown → "New" list with "Add as shadchan".
- Rules are simple, offline and in one module with fixture tests (English, Hebrew, vCard, plain chat, mixed). No AI in the app.

## Stages and who builds them
Fable (expensive; only the hard parts, ~2 hours):
- **F1** Cloud Run function: webhook verify + signature, store messages/statuses, download media, send text/template/media, list-since API for the app, key check. Plain step-by-step deploy guide for the owner (`spec/whatsapp/setup.md`).
- **F2** Data: new IndexedDB stores (schema bump, export/import/reset, backups), client module `app/js/wa.js` (pull, send, statuses, 24 h window, retry when offline).
- **F3** Routing module `app/js/wa-route.js` + fixture tests.
- **F4** Playwright round trip with a fake Meta + fake function: receive, route, reply, status ticks. Add a line to TESTS.md.
- End: update this file's "Status" and the Session handoff, commit, push.

Opus (normal parts):
- **O1** Messages page (list, unread, search, New list) + chat screen (bubbles, ticks, files, reply box, 24 h note, SMS button, template button with cost). `data-id` labels. Check at 360 / 390 px.
- **O2** Settings → WhatsApp (switches, connection status, test message) + owner setup guide for Meta app, test number, Google Cloud project with a $1 budget alert.
- **O3** Home "N new messages", Messages button on a contact's page, notifications (web push from the function, service worker).
- **O4** Android Share target (manifest `share_target`) → Add Person with the file. Profiles → Drive folder; Claude instructions "format 5".
- **O5** Templates (2–3 neutral ones to submit), one-time import of exported WhatsApp chats.
- **O6 = W4** Guide to move the main number from the WhatsApp app to the API.
- **O7 = W5** Auto contact 2–3 a day: template only, preview on Home with Skip, set time, never Shabbos/Yom Tov or at night, STOP → do not contact, wait 3 months, pause on low quality rating, choose who.

## What F1–F4 built (read this before any O stage)
Files: `app/whatsapp/index.js` + `package.json` (the function) · `app/js/wa.js` (the phone's side) · `app/js/wa-route.js` (labels) ·
`tests/whatsapp/` (tests) · `spec/whatsapp/setup.md` (owner's Google guide; O2 adds the Meta guide and links to it).

**Function** (one file, CommonJS, entry point `zugdeskWhatsapp`; settings `WA_TOKEN WA_APP_SECRET WA_VERIFY_TOKEN WA_PHONE_ID APP_KEY BUCKET`, optional `GRAPH_VERSION`, default v26.0).
Meta: `GET/POST /webhook`. App (header `X-ZugDesk-Key`): `GET /api/ping[?check=1]` · `GET /api/since?cursor=N` · `POST /api/send` · `POST /api/upload?name=&mime=` (raw body) ·
`POST /api/read` · `GET /api/media?id=` · `GET/POST /api/drive`. `VERSION` in the function must be ≥ `FUNCTION_VERSION` in wa.js: raise both when the app needs something new.
- Every write gets the next number (`seq`) in one Firestore transaction; the app keeps the last number it read (per device, in localStorage, not in backups).
- A send is written down before Meta is called, under the phone's own message id, so a repeated try is sent once. Meta's refusal = `failed` with the reason; Meta down = nothing sent, the phone tries again.
- Files: fetched from Meta into the bucket (8 s limit inside the webhook, otherwise on first open). Sending: up to about 30 MB (Cloud Run's limit).
- **Drive (decided):** the function cannot write to Drive. Every received document or picture is marked `drive: 'wait'`; the owner's Apps Script (runs as the owner) asks `GET /api/drive`, fetches each file with `/api/media`, saves it to "ZugDesk WhatsApp profiles" and answers `POST /api/drive { done: [ids] }`. The script part is O4.
- Not built here: web push (O3), template list (O5; add `WA_BUSINESS_ID` then).

**Phone** (`wa.js`; all exports work with WhatsApp off and then make no request):
`getConfig / setConfig` (`on`, `address`, `key`, `readTicks`; own localStorage entry `store.WA_KEY`) · `ensureKey / newKey` · `addressLooksRight` · `testConnection` · `onStatus / status` · `start` (called from app.js: pull on open, each minute while showing, on coming online) · `round` · `pull` · `send(chatId, { text | file | template, replyTo })` · `flush` · `resend` ·
`listChats` (name, contactId, isNew, unread, last, windowOpen, windowUntil, toFile) · `messagesFor` · `windowFor` · `markRead` · `unreadTotal` · `setKind` · `setFiled` · `mediaUrl / mediaBlob` · `tickOf` · `chatIdForNumber` · `MESSAGES`.
- Stores (Single v4, Shadchan v2; in backups, Reset and device sync by themselves): `waMessages` `{ id, chatId, to, number, dir, at, type, text, media{mime,name,size,stored,voice}, contacts, location, reaction, replyTo, forwarded, wamid, status (queued|sending|sent|delivered|read|failed|received), statusAt, error{code,title,detail}, template, paid, drive, senderName, seq, kind, why, kindBy (rule|owner), filed }` and `waChats` `{ id, number, readAt }`. The chat list is worked out from the messages (no second copy).
- `spec/build-handoff.md` section C does not list these two stores (that file is not to be edited); this list is the reference.
- File bytes stay with the function and are held only while the app is open. "Add as idea" (O1/O4) must copy the file into `store.attachments` with `mediaBlob`.
- Device sync (S9a): WhatsApp records never make "changed on both devices" copies (`NO_CLASH` in store.js); each device also pulls for itself.
- Chat id `wac_9725…`, number shown `009725…`. A person who hides their number has chat id `wac_u_…` and no number (Meta's user id; written from Meta's documents, not tried with a real one).

**Labels** (`wa-route.js`): `route(msg) → { kind: chat | profile | contact, why }`, `contactCards(msg)` (name and numbers for Add shadchan), `profileFields(text)` (first guess of name and age), `parseVcard`, `KINDS`, `kindLabel`. A text is a profile with 3 different signs, or 2 signs and 3 "Label: value" lines. To teach it a new case: add the text to `tests/whatsapp/route.test.mjs` first, then the word to `SIGNS`.

**Tests:** `node --test "tests/whatsapp/*.test.mjs"` (20 label fixtures, 12 function tests) and `node tests/whatsapp/roundtrip.mjs` (browser, 12 steps). No npm needed.

**Not tested (needs real accounts):** the 40 lines that talk to real Firestore and Cloud Storage (`realDeps` in index.js), the real Meta, the Google console steps in setup.md.

## Status
- 30 Nov 2026: plan written.
- 30 Nov 2026: **F1–F4 built** (function, stores + wa.js, labels, tests). Nothing shows in the app yet: WhatsApp stays off until O2 gives it a Settings screen. Next: **O1, O2** (Opus). Ask the owner the bottom-bar question (see "Not decided yet") when starting O1.
- 30 Nov 2026: **O1, O2 built.** `app/pages/messages.js/.css` (list `#/messages`, chat `#/messages/:chatId`), `app/pages/settings-wa.js` (Settings → WhatsApp), `spec/whatsapp/meta-setup.md` (Meta guide; setup.md links to it), test `tests/whatsapp/pages.mjs`.
  "Add as idea" saves the original as a `sources` record (with `waMessageId`) + the file in `attachments`, marks the message `filed: { sourceId }`, then opens Add Person from that original. "Add shadchan" fills the contact form (`contact-form.js presetNew`) and marks a contact card `filed: { contactId }` on save.
  Template after 24 h: only Meta's `hello_world` for now (test number); own templates in O5 (`TEMPLATES` in messages.js). Next: **O3**.
