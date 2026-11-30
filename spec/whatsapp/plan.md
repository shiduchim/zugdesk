# WhatsApp inside ZugDesk: plan (owner decided 30 Nov 2026)

Read this file only, plus the code files a step names. Do not read source/, other spec files or the old research.

## Owner's decisions
- All WhatsApp for the owner's shidduch number goes through ZugDesk: messages arrive in ZugDesk, the owner replies in ZugDesk.
- Route: **Meta WhatsApp Cloud API directly** (no partner, no coexistence). The number is used only for shidduchim, so it leaves the WhatsApp phone app (stage W4). Build and test on Meta's free **test number** first.
- Must stay free in normal use: incoming and replies within 24 h are free; a paid template (~4 c) only when the owner restarts a chat after 24 h. Always show the cost before a paid send. Offer the free "Send SMS: please WhatsApp me" button first.
- Phone: **Android**. Groups stay on a second number in the normal WhatsApp app (an API number cannot join groups); profiles from groups reach ZugDesk by Share (Android) or by forwarding to the ZugDesk number.
- Everything is under **Settings → WhatsApp**, every part with its own On/Off, all off by default. Off = no request outside the app's address (same rule as S8a).
- Not decided yet, ask the owner in one line when building the screen: where Messages goes in the bottom bar (6th tab / replace My Profile / button on Home only). Default if no answer: a Settings switch "Show Messages in the bottom bar", replacing My Profile.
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

## Status
- 30 Nov 2026: plan written. Nothing built yet. Next: F1–F4 (Fable).
