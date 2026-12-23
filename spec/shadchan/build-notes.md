# Shadchan Mode — build notes (for whoever builds S4 to S7)

Read this before any Shadchan Mode stage. It says how S1 was built and what the later stages
must keep to. The owner-facing design is `design.md`; this file is for the code.

## 1. How the two modes live together

- `app/js/mode.js` — `MODE`, `isShadchan`, `switchMode()`. The mode is a device setting
  (`mode` in `zugdesk.prefs`). **Switching reloads the app**, so the mode never changes while a page
  is open. Every module may read `isShadchan` as a constant.
- `app/js/db.js` — two IndexedDB databases: `zugdesk` (Single Mode, untouched) and
  `zugdesk-shadchan`. Same store names in both, so shared pages work on either.
- `app/js/store.js` — binds every collection to the database of the current mode. Pages keep
  importing `store` as before. Only `exportAll`, `importAll` and `resetAll` touch both databases.
- `app/js/app.js` — bottom bar, page titles and routes per mode.
- Shared pages (Home, Contacts, Add Person, person card, Settings) are **one file for both modes**.
  Where they must differ they branch on `isShadchan`, in as few lines as possible.
  A Single Mode file is changed only to make it shareable, never to change what Single Mode does.

Shadchan-only files: `pages/singles.js` (Guys and Girls), `pages/singles-data.js`,
`pages/singles.css` (all Shadchan Mode page CSS), `pages/sh-shidduchim.js` (the list),
`pages/sh-shidduch-detail.js` (one shidduch), `pages/sh-shidduch-data.js` (records and every change),
`pages/sh-shidduch-parts.js` (bar, End sheet, New idea sheet, the card's Shidduchim tab),
`pages/deleted.js`, `js/seed-shadchan.js`.

Routes in Shadchan Mode: `/home`, `/guys`, `/girls`, `/shidduchim`, `/shidduchim/:id(/dates|/history)`, `/contacts…`, `/settings`,
`/deleted`, and the shared `/people/new…`, `/people/:id…` (Add Person and the single's card).
`/people` alone redirects to Guys or Girls. `/profile` does not exist.

## 2. Records

A **single** is a `people` record: exactly what Add Person saves, plus these fields
(all optional; the form keeps unknown fields when it saves, so nothing is lost):

| Field | Meaning |
|---|---|
| `kind` | `'guy'` or `'girl'` (indexed) |
| `status` | `available` · `busy` · `engaged` · `paused` · `not-relevant`. Missing = available. Words live in `singles-data.js` |
| `busyUntil` | date, when Busy was set by hand ("check again on …") |
| `starred` | `true` = "Working on" |
| `minAge`, `maxAge` | "looking for" age range as text. `maxAge` already existed ("Up to age") |
| `talkTo` | id of one of the single's `contactCards` (parent, the single, or another shadchan) |
| `confirmedAt` | date the single last confirmed they are still looking |
| `statusBy` | id of the shidduch that set Busy / Engaged by itself (S3). Empty = the shadchan chose the status by hand |

**Contacts**: same record as Single Mode. Default roles here: parent, shadchan, reference, rav, other.

**Shidduch**: built in S3; the shapes are in section 7. `pages/shidduch-data.js` (Single Mode: "me and one
person") is not used for these records; only its look (bar, lanes, bubbles, `shidduchim.css`) is shared.

## 3. Recently deleted (nothing is hard-deleted)

In Shadchan Mode `store.<collection>.remove(id)` only marks the record (`deletedAt`, `deletedBatch`).
`list / get / byIndex / count` never return marked records, so pages need no special code.

- Deleting one thing with its parts: wrap it in `store.asOne(async () => { … })`. It then shows as
  one line in Recently deleted and is restored whole.
- Taking a link off a record that stays (a conversation shared with someone else):
  `store.unlink(collection, record, field, id)`. Restore puts the link back.
- `store.listDeleted()`, `restoreDeleted(batch)`, `eraseDeleted(batch)`; `purgeExpired()` runs when
  the app opens (30 days, `KEEP_DELETED_DAYS`).
- Never call `idb` directly from a page. Never read a whole store just to count or to find deleted
  things: every store has `deletedAt` and `unlinkedIn` indexes for that.
- **S3 must** stop a single being deleted while a shidduch points at them, or delete the shidduch
  in the same `asOne` (the Single Mode guard in `person-card.js` looks at `personId`, which is not
  used here).

## 4. Backup

One file: `{ app, schemaVersion, prefs, data: <Single Mode>, shadchan: { schemaVersion, data } }`.
A backup from before Shadchan Mode has no `shadchan` part: importing it leaves Shadchan Mode alone.
The mode itself is never taken from a backup. `store.lastBackupAt()` / `noteBackupMade()` are ready
for the backup reminder (S4). Since S6 the file can leave attachments out (`noFiles: true`; importing it never touches the
device's files) and is locked with a password by default (section 10).

## 5. Rules that came out of S1

- No outside services. Fonts are in `app/fonts` (`css/fonts.css`). The service worker ignores
  anything that is not from the app's own address.
- New page: add it to `SHELL` in `sw.js` and bump `CACHE`.
- New pages keep their words in one `T = { … }` object at the top of the file.
- Scale target is 3,000 singles. `singles.js` draws 60 rows and has "Show more"; S2 replaces that
  with loading on scroll and one in-memory search index. Avoid `store.attachments.list()` (it reads
  every file into memory); use `byIndex('personId', id)`.
- The person card hides Single Mode's "Short versions" tab and the interest buttons in Shadchan Mode.
  `p.shortVersions` still exists on the record; S5 (Send) can offer it as the short profile text.
- Home's "Review X's answer" suggestion is off in Shadchan Mode (`home-data.js`); S3/S4 bring the
  two-sided version.
- Checks: `TESTS.md`, section "Shadchan Mode".

## 6. What S2 added (for S3 onwards)

- `singles-data.js` → `singlesIndex()`: one in-memory index of all singles (fields, answers, contact
  cards, pasted originals, open-shidduch flag). It rebuilds by itself when `people`, `sources` or
  `offers` change. Find a match (S5) should reuse it with `applyFilters()` instead of reading the store.
- The open-shidduch dot (`singles.row-open`) reads `offers` through `isOpenShidduch()`: status `offer` or
  `progress`. An idea, an ended and an engaged shidduch do not count as open (S3).
- `pages/single-panel.js`: the Shadchan panel on the card's Profile tab. Busy by hand sets `busyUntil`
  and makes a follow-up. S3 sets Busy by itself while dating; keep `busyUntil` empty in that case.
- Add Person in Shadchan Mode asks "Looking for ages from … to …" (`minAge`, `maxAge`).

## 7. What S3 added (Shidduchim with two sides)

**Records** (all written only by `pages/sh-shidduch-data.js`):

| Store | Shape |
|---|---|
| `offers` | one per couple, ever: `{ guyId, girlId, guyName, girlName, status }`. `status` is `idea` · `offer` · `progress` · `engaged` · `ended`, rewritten on every change from the current try |
| `tries` | `{ offerId, guyId, girlId, n, phase, sides: { guy, girl }, refsChecked, endedBy, saidNo, endedReason, endedAt, told: { guy, girl }, engagedAt, startedAt }`. `phase` is `open` · `dating` · `engaged` · `ended` |
| a side | `{ answer, askedAt, answeredAt, toldBy }`; `answer` is `''` (not asked) · `asked` · `thinking` · `yes` · `no` |
| `dateEvents` | `{ tryId, offerId, n, when, where, status, sides: { guy, girl } }`; a side here also keeps `feedback` (private) |
| `stageEvents` | one history line: `{ tryId, offerId, text, source, eventAt, kind, at }` |

**Rules the code keeps**

- The lane is never typed. `laneOf(try)`: ended or engaged → Ended; dating → In Progress; any side asked → Offers;
  otherwise Ideas. Try Again starts a new try that is an idea again.
- The answers that matter now are those of the **round**: the offer, or the latest date that was not cancelled
  (`roundOf`). While that date is still ahead, nobody is asked anything and the bubbles are hidden.
- `nextStep(m)` gives the one "your move" / "waiting N days" of a shidduch. **S4 must build Home's "Your move" and
  "Waiting for them" from `loadAll()` + `m.step`**, not work it out again. An idea has no move (design rule 5).
- Tracking is a by-product: an answer after a date marks that date Happened; saving a new date marks both sides
  Yes, moves the shidduch to In Progress and sets both singles Busy (`statusBy`). Ending frees them again.
- No is never set directly: it goes through `endDialog` → `endTry`, which asks who already knows. Sides that were
  part of it and were not told give "Your move: tell …" (`needTelling`).
- Every change returns `{ undo }` (a snapshot of the offer, try, dates and the two singles' status). Undo erases
  what the change added with `store.discard()`, so it never lands in Recently deleted.
- Deleting: a single with a shidduch in Offers or In Progress cannot be deleted (`person-card.js`). Ideas and
  finished shidduchim are removed with the single in the same `asOne`. A shidduch can be deleted alone
  (`removeShidduch`); Restore calls `reapplyStatus` so a dating couple is Busy again.
- `createIdea(guyId, girlId)` and `pairOf` / `pairDetail` are ready for **Find a match (S5)**: one record per couple,
  and the text for "Already tried". "Not a fit" is not built yet (S5).
- **Send (S5)** replaces the "Mark his / her side asked" button: after "Yes, I sent it" call
  `setAnswer(m, side, 'asked')`.
- Lists never read history lines: `loadAll()` reads offers, tries and dates; `loadOne(id)` reads the rest by index.
- `singlesIndex()` now also returns `people` (a Map by id) and refreshes only the open-shidduch dots when `offers`
  change, so tapping an answer does not rebuild the search text of 3,000 singles.
- `Element.append(null)` writes the word "null" on the page. Use `h()` (it skips empty children) or `''`.

## 8. What S4 added (Home from blocks)

- `pages/sh-home.js`, loaded by `home.js` only in Shadchan Mode (top-level `await import`). home.js still draws Notes, Follow Ups and History;
  sh-home.js puts them, with To do / At a glance / My singles, into `home.blocks` in the saved order (`shHomeBlocks` pref, `layout()`).
  Block wrappers are made once and only re-ordered when the layout changes, so typing in a note never loses focus.
- To do = `m.step` from `loadAll()`: `move` rows (ask / date / tell buttons) and `wait` rows (Remind, Got an answer). No rules are repeated.
- Got an answer calls `setAnswer`; No goes through `endDialog`. Remind never records anything.
- `searchShidduchim(SH, has)` feeds Home search. `editHome()` is also used by Settings.
- S5: “No open shidduch” rows should open Find a match instead of the card; Send replaces “Mark … asked” in Your move too.

## 9. What S5 added (Find a match and Send)

- `pages/sh-match.js`, route `/match/:id`. Reads `loadAll()` (pairs) + `singlesIndex()` + `applyFilters()`; filters per single in memory,
  starting from `minAge`/`maxAge` and Available. Groups: fresh, Age not recorded, Already tried (an `offers` record exists), Not a fit.
- **Not a fit** is kept on both singles: `notFit: { [otherId]: { reason, at } }` (`singles-data.js` `notFitOf`, `setNotFit(a, b, reason | null)`).
  Saved with `saveMany` so `updatedAt` is kept and Guys / Girls order does not change. `ageNotes(a, b)` gives the age-mismatch notes.
- `pages/sh-send.js` `sendSheet(m, side)`: `side` is the side being asked; the profile sent is the other single's. Ticks are the
  `shSendTicks` pref. After “Yes, I sent it” it calls `setAnswer(m, side, 'asked', { note })`; `note` is a history line (`kind: 'sent'`)
  written before the Asked line, and Undo removes both. Send buttons replace Mark asked only in the offer round; after a date, Mark asked stays.
- `suggestedFor(p)` moved from `person-card.js` to `people-data.js` (shared by Single Mode's Short versions and Send). No change in Single Mode.

## 10. What S6 added (locked backup, size check)

- `js/backup.js`: `makeBackup({ password, files })`, `lock()`, `unlock()`, `isLocked()`. Locked file =
  `{ app, locked: 1, exportedAt, noFiles?, kdf: PBKDF2-SHA-256 310 000 rounds + salt, cipher: AES-GCM + iv, zip: 'gzip' | '', data }`
  (base64). The inside is the normal backup JSON, so `validateBackup` / `importAll` are unchanged. Nothing about the password is stored.
- `pages/backup-sheet.js`: `exportSheet()` (lock on by default, password twice, include files tick) and `importBackup(file)`
  (asks the password, then the old Replace / Merge questions). Used by Settings and by Home's backup reminder. Styles in `base.css`.
- `store.exportAll({ files })`, `store.fileCount()`. Locking needs `crypto.subtle`, i.e. the https address (or localhost).
- S6 size check: every page of both modes at 320 / 360 / 390 / 430 / 768 / 1280 px with the demo: no sideways scroll, no "null",
  no errors, no request outside the app's address.
- Address and the test round: `test-round.md` (owner decisions). S7 sync must read and write the same backup JSON (locked) as its unit.

## 11. What S7 added (phone and computer in step, by file)

- Owner decision: **nothing online for now** (no Dropbox, no mailbox). Devices stay in step by moving the backup file.
- `store.importAll(json, 'merge')` now keeps, for each record on both sides, the copy with the later `updatedAt` (the backup's copy wins on a tie
  or when neither has one). Returns `{ total, keptHere }`. Shadchan Mode deletes are marks with a newer `updatedAt`, so they carry over;
  Single Mode still erases at once, so its deletes do not carry over. `setMeta` now stamps `updatedAt` so choices and categories merge the same way.
- Settings → Backup has the how-to (`settings.in-step`). Merge texts in `backup-sheet.js` say "changed last wins".
- Known limits: something erased for good (Delete forever, 30-day clean-up, Undo of a new record) can come back from an older file of the other device,
  as a deleted item. Settings (prefs) still come from the file. A later online way only has to move the same file and call Merge.

## 12. Plan for S8: online copy in Google Sheets (S8a built 28 Nov 2026, S8b built 29 Nov 2026 in a small form; owner decided Nov 2026; plan reviewed 28 Nov 2026)

Two stages. "Read CLAUDE.md. Build S8 from build-notes section 12." builds **S8a only**. S8b starts with
"Read CLAUDE.md. Build S8b from build-notes section 12." Use Opus; ask the owner before a Fable review at the end.

**Owner's decision (replaces the earlier Dropbox / own-mailbox plan):**
- For the owner only, for now. Settings gets an **"Online copy (Google Sheets)"** switch, **off by default**. Off = the app works exactly as today
  (phone only, no request outside the app's address). Other people's apps never touch it unless they set it up themselves.
- Why Sheets: the owner wants Claude (claude.ai with the Google Sheets / Drive connector) to read and update the data, e.g. paste a WhatsApp
  export into Claude and say "update my ZugDesk sheet". The phone then picks up the changes with Sync.
- Both modes, but **Single Mode first** (that is what the owner uses). Sync runs only while the app is in Single Mode; in Shadchan Mode the
  section says "coming later". Shadchan Mode gets its own sheet later with the same code.
- Data in the sheet is **not locked** (Claude must read it). It sits in the owner's own Google account, and it holds other people's details.
  Say this plainly in Settings.
- The phone stays the main copy and works fully offline; the sheet is a second copy.

**What the review changed, and why (do not go back to the first plan):**
- First plan: Claude edits cells in the data tabs, the phone pulls rows and "newest `updatedAt` wins per record". Problems found:
  - It loses data. Claude changes the city in the sheet, the owner changes the phone number of the same person on the phone: whichever copy
    has the later time replaces the whole record, and the other change is gone without a word.
  - It trusts Claude's clock and typing. A forgotten or badly typed `updatedAt` means the change is never picked up, or it wins when it should not.
  - A row cannot carry a record safely. Records have lists and nested parts (`contactCards`, `answers`, `contactIds`), text numbers (`age: '29'`),
    three kinds of dates (`at` is ISO in UTC, `dueAt` is `YYYY-MM-DD`, a date's `when` is local `YYYY-MM-DDTHH:MM`). Sheets turns such cells into
    numbers and dates, drops leading zeros of phone numbers, cuts a cell at 50 000 characters and runs anything that starts with `=`.
  - Raw edits skip the app's rules. A shidduch answer is not one cell: it also moves the lane, writes History and (Shadchan Mode) the singles' status.
  - The Drive connector seen in this project can read a file and make a new file, but it has **no tool to change a cell**. The owner's claude.ai
    may differ; it must be checked first (below).
- New rule (simplest safe one): **the data tabs go one way only, phone → sheet. Claude never writes records.** Claude reads the tabs, then leaves
  its changes in one separate place ("From Claude"). The phone picks them up with Sync, shows them, and applies each one to **its own current copy**
  with the app's own code. So there is no merge, no clock to compare, nothing Sheets can spoil on the way back, and Undo already exists
  (the "Add from paste" preview in `pages/claude-import.js`).
- The sheet is **not a backup** (owner: fine). A new phone still starts from a backup file (sections 10 and 11); the backup reminder stays.

**Owner's answer from the CRM (Nov 2026): settled, use the same way.** In the owner's CRM, Claude never writes to the Sheet:
- Claude (claude.ai, **Google Drive connector**) drops a small file into a Drive folder ("… Import inbox"). The Sheet's own Apps Script
  opens each file, checks the name matches, logs the old value, locks the Sheet (LockService) while writing, skips rows that fail,
  then renames the file "Imported … – N done, N failed". Claude could write cells but deliberately does not (skips checks, clashes with other writers).
- Claude **reads** through a CSV index file the script keeps up to date in Drive (not the Sheet itself).
- So for ZugDesk: **S8b uses a Drive folder "ZugDesk inbox"** (the folder form below), and **S8a's script also writes a read-only
  "ZugDesk for Claude" file** (one CSV per tab, or one text file) in a "ZugDesk" Drive folder after each push, for Claude to read.
  The owner's 5-minute check below is then only: can Claude read that file and make a new file in the inbox folder (it already does both in the CRM).
- Difference from the CRM: the phone applies the updates, not the script (the app's rules, Undo and the "Ask me first / Add at once" switch).
  The script only hands the inbox files to the phone on Sync and then renames them "Taken … ".
- Not copied: the CRM's hourly job and its "deploy code to Apps Script from GitHub". The owner pastes the script once (Settings → Copy the script);
  the script checks its own version and the app says "Update the script" when it is old.

**Before building: a 5-minute check by the owner** (give step-by-step words). In claude.ai, with a test sheet that has 3 tabs and about 50 rows, ask Claude to:
(a) read all three tabs, (b) add a row at the bottom of one tab, (c) make a new text file in a Drive folder. Write the answers here.
- (a) fails or only the first tab is read → stop and tell the owner; S8 needs a different shape.
- (b) works → S8b uses the `From Claude` tab. Only (c) works → S8b uses a Drive folder "ZugDesk inbox" instead (same content, one file per update).
- S8a needs only (a).

### S8a: the online copy (phone → sheet). Claude can read it; its answers still come in by Paste, as today

1. **The sheet.** One Google Sheet, kept private (never shared by link). One tab per store, named exactly like the store:
   `people`, `contacts`, `offers`, `tries`, `dateEvents`, `stageEvents`, `notes`, `events`, `followUps`, `sources`, `interests`, `folders`.
   Not sent: `profile`, `profileVersions`, `shares` (not needed for WhatsApp updates; later if asked), `attachments`, `activity`, `meta`, prefs.
   Not sent: demo records (`demo: true`), so Claude never matches a name to an invented person; and records in Recently deleted.
   - Each row = one record. A **fixed column list per store, written in `js/sync-sheets.js`**: `id` first, then the fields from the real records
     (check `seed.js` and the forms, not this note), `updatedAt` last, then `other` (any remaining top-level fields as `name: value` text).
   - Everything is written **as readable text**, because nothing is read back: lists joined with ", "; `contactCards` as "shadchan: Mrs. Cohen 053…; mother: …";
     `answers` as "pStatus: Never been married; …"; true / false as yes / no; ISO times as `YYYY-MM-DD HH:MM` in the phone's time;
     `dueAt` and `when` as they are. Id fields stay ids (Claude needs them); next to `contactIds` / `personIds` / `personId` / `contactId` add a names column.
   - `updatedAt` is written exactly as stored. It is only ever compared with "is it the same text", never "which is later".
   - A cell longer than 45 000 characters is cut, ending with "… (cut; the full text is in the app)".
   - Extra tab **`For Claude`**: what each tab is, that the tabs are a copy ("changes typed here are not picked up and can be overwritten"),
     and until S8b: "answer with a ZUGDESK block as in my instructions". The script marks the data tabs with an edit warning (`protect().setWarningOnly(true)`).
2. **The bridge: a Google Apps Script** bound to the sheet, deployed as a web app: Execute as **Me**, Who has access **Anyone**
   (not "Anyone with a Google account": that shows a sign-in page and the app's request fails).
   - The app calls it with `fetch(address, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON, redirect: 'follow', credentials: 'omit' })`.
     Plain text and no other headers = no browser pre-check (the script cannot answer one). Google answers with a redirect to
     `script.googleusercontent.com`, which the browser follows by itself. **Both addresses must pass the owner's filter**: test on the phone first.
   - Everything goes in the POST body, the key too. Never in the address (no `?key=`), never a GET.
   - `doPost` is one `try / catch` and **always answers JSON** (`ContentService … MimeType.JSON`): `{ ok, version, … }` or `{ ok: false, error }`.
     A crash page from Google has no JSON: the app reads the answer as text, tries `JSON.parse`, and on failure says "Could not reach Google".
   - Every action first checks the key, then takes `LockService.getScriptLock()` with `tryLock(20000)`. No lock = `{ ok: false, error: 'busy' }`; the app tries again later.
   - Actions (S8a): `ping` (for "Test connection"); `state({ tabs })` → for each tab its header row and the list of `[id, updatedAt]`, makes missing tabs,
     and says which device wrote last; `write({ tab, header, rows, removeIds, replace, device })`.
   - `write` reads the tab once (`getDisplayValues`), changes rows by id in memory, takes out `removeIds`, then writes the whole tab back with **one**
     `setValues` and clears what is left below. Never one call per row. Before writing, the range is set to plain text (`setNumberFormat('@')`), and a value
     that starts with `=` or a plus sign gets a leading apostrophe: dates, numbers, phone numbers (leading 0 / 00) and formulas all stay text.
   - Limits: Google allows a call 6 minutes, but the app gives up after 60 s. At most 1 000 rows per call (first upload = several calls, show "Uploading 3 of 12").
     Writing by id can be repeated safely, so a call whose answer got lost is simply sent again.
   - The script text lives in the repo (`app/sync/zugdesk-sheet.gs`, with `const VERSION`), Settings has a "Copy the script" button. The app expects a version;
     an older one shows "The script in your sheet is old" with the steps (paste → Deploy → Manage deployments → Edit → New version: the address stays the same;
     "New deployment" would make a new address).
   - The script has **no action that sends the records out**. Someone who got the address and the key could spoil the sheet (the next Sync repairs it,
     and Sheets keeps a version history) but could not read the data through the script.
   - Why a script, not Google sign-in from the app: no sign-in that runs out every hour, works on iPhone, and the owner's CRM already uses this way.
3. **The key.** Made by the app (`crypto.getRandomValues`, 32 bytes as hex). "Copy the script" puts it into the copied text (`const KEY = '…'`);
   the file in the repo only has a placeholder. Never commit a real key or address.
   - On the phone the address, key, device id and last-sync time live in their **own** localStorage entry (`zugdesk.sync.single`). Not in prefs, not in `meta`:
     both travel inside backup files. localStorage is fine here: whoever can read it can already read all the data on the same phone.
   - "New key" button = new key, copy the script again, deploy a new version. To cut the link completely: Manage deployments → Archive.
   - Reset and Import with Replace **turn the switch off** (otherwise the sheet would be emptied or filled with the demo).
4. **In the app** (`js/sync.js` = when to run; `js/sync-sheets.js` = rows and calls; every new element gets a `data-id`, colours and sizes from tokens):
   - Settings section "Online copy" (`settings.online…`): the switch, the web app address, "Copy the script", "Test connection", "Sync now", "Last synced …",
     one plain error line, and the setup steps in plain words (make a sheet → Extensions → Apps Script → paste → Deploy → Web app → Me / Anyone →
     "Google hasn't verified this app" → Advanced → Go to … → Allow → paste the address here → Test connection).
   - **Sync** = ask `state` → compare with the phone (`store.<collection>.list()`) → send rows whose id is missing or whose `updatedAt` text differs →
     send `removeIds` for ids the phone no longer shows (deleted, erased, demo). The sheet itself says what it holds, so no "sent" list is kept on the phone
     and an import, a restore or a hand-spoiled sheet all repair themselves. Header different from the app's column list → send that tab whole (`replace`).
   - Safety stop: if one Sync would take out more than 20 rows **and** more than a quarter of a tab, do nothing and ask
     "The phone has far fewer records than the sheet. Make the sheet match the phone?"
   - One device only: `state` returns the last device id; if it is not this phone, ask before sending ("Another device is sending to this sheet").
   - Runs: Sync now; when the app opens; when it comes back to the front (if 5 minutes passed); about 30 s after a change (`store.subscribe`), then only
     the tabs that changed. One Sync at a time; a second request waits and runs once after. Never while offline. Never blocks the screen:
     a small "Synced" / "Could not reach Google" line. No service worker change is needed (it leaves POST and other addresses alone).
5. **Tests.** Playwright with a fake web app (`page.route` on the address, a small sheet in memory): first upload in parts; change one record → one row sent;
   delete → row removed, restore → row back; erase forever → row removed; demo never sent; wrong key; "busy"; a non-JSON answer; offline; safety stop;
   switch off = no request outside the app's address (keep the S6 check); the key is not in an exported backup.
   Then on the owner's phone with a real sheet: these values must look the same in the sheet as in the app: `0044 7700 900123`, `052-555-0001`, `29`,
   `2026-11-17`, `=1+1`, a Hebrew name, a 3-line note. Add the lines to `TESTS.md`. Raise `APP_VERSION`.

### S8b: Claude's changes come in with Sync (no copy and paste)

1. **Where Claude writes.** The `From Claude` tab (or the "ZugDesk inbox" folder, by the owner's check). One row = one update: `sent` (Claude's words, not used),
   `text`, and two columns only the script fills: `key`, `status`. `text` is a **ZUGDESK block, the same format the app already reads**
   (`CLAUDE_INSTRUCTIONS` / `parseBlock` in `pages/claude-import.js`). Claude adds rows at the bottom and changes nothing else.
2. **Script:** action `inbox({ taken })`: gives every row without a `key` a new one, marks the rows named in `taken` with `status = taken <time>`, returns the rows
   with no status. It reads with `getDisplayValues` and checks `getFormulas`: a cell holding a formula is not run through, it is returned as
   "could not read" (a WhatsApp text can try to plant one). Folder form: read the new files, then move them to a "Done" folder.
3. **App:** Sync also asks `inbox`. New updates are kept on the phone (own localStorage entry, with their keys; the last 500 keys are remembered so nothing is
   added twice if an answer got lost). Home shows one line, "Claude sent 2 updates" (`home.claude-inbox`); a tap opens the existing preview
   (`openImport(text)`), one update at a time: Add, or Skip. **Nothing changes the data before the owner taps Add**, and the existing Undo works.
   This already covers new singles, shadchanim, to dos, answers and dates, with the duplicate check, in both modes.
3b. **Owner's switch (Nov 2026: "a switch for both options, so I can see which I like better")**: Settings → Online copy →
   "Claude's updates": **Ask me first** (default, as in 3) / **Add at once**. Add at once runs the same `openImport` code without the preview
   on every Sync, then Home shows "Claude added 3 things" (`home.claude-added`); a tap lists each one (same wording as the preview) with **Undo** per item
   and "Undo all". Same rules, same allowed fields, same duplicate check: only the tap is skipped. Anything the preview would mark as unsure
   (possible duplicate, unknown id, Unclear) is **not** added at once; it waits in "Ask me first" style. Undo list kept for 7 days.
4. **Changing a saved record** (what the old plan called "Changed by Claude"): a new block section, because now Claude can see ids:
   `[Change]` · `Tab:` · `Id:` · `Field:` · `New:` · `Why:`. Raise `FORMAT_VERSION` to 4 and update `CLAUDE_INSTRUCTIONS` and the `For Claude` tab.
   - The preview shows "Shira Adler · City: Beit Shemesh → Jerusalem · why". Add changes **that one field** on the phone's current record
     (`store.save`, so the phone stamps the time). Other fields the owner changed meanwhile are untouched: this is the per-field rule.
   - Allowed: the plain text fields of `people` and `contacts` only (name parts, age, city, occupation, about, looking, phone, email …: an exact list in code).
     About / notes: `Add:` puts text at the end instead of replacing. Not allowed: ids, links, lists, anything in `offers` / `tries` / dates
     (those go through `[Update]` / `[Date]`), and deleting. Unknown id, tab or field → the card says "Could not use this change" and stays a note.
   - Undo puts the old value back only if the field still holds Claude's value.
   - Values go through the existing `phoneOf` / `whenOf`; everything is shown as text (`h()`), never as HTML.
5. **Rules for Claude** (`For Claude` tab, also in Settings to copy): read the tabs first; find people by name and check the city / shadchan; use the `id`
   from the sheet for `[Change]`, never invent an id (new people are `[Single]` sections; the app makes the ids and the links); never edit the data tabs;
   one new row per update; when unsure, write it under `Unclear` instead of guessing.
6. **Tests:** fake web app with two updates → Home line → Add / Skip / Undo; the same update offered twice is added once; a `[Change]` to a field the phone
   also changed elsewhere keeps both; a not-allowed field; a formula cell. Then the owner's real round: WhatsApp export → Claude → Sync → Home.

### What S8b added (built 29 Nov 2026, small form after a Fable UX review; owner chose it)

- Script **v3** (one update for S8b and S9b): action `inbox({ device, taken })` reads the Drive folder "ZugDesk inbox" (plain text, JSON or a
  Google Doc; at most 20 files, 200,000 characters each). A file is **claimed by the first device that asks** (script property `inboxClaims`), so
  it never shows on two devices. `taken` = files that device has kept: renamed "Taken <time> · …" and moved to "ZugDesk inbox/Done".
  The For Claude tab and "ZugDesk for Claude" header now say how to send an update. Google Docs need `DocumentApp` (one new permission).
- `js/inbox.js`: own localStorage `zugdesk.inbox.single` (`items`, `taken`, last 500 `seen` ids, `scriptOld`). `check()` after every good sheet
  sync and after every good device round (`sync.afterDeviceRound`); an old script → `scriptOld`, shown in Settings. Single Mode only.
- Home (Single Mode): `home.claude-inbox` "Claude sent N updates" → `openImport(combined, { inbox })`: all waiting files as ONE block
  (a file without a block becomes a [Note]); title "From Claude", button "Add all (N)", "Throw these away" (`bulk.discard`). Nothing changes before Add all;
  the usual Undo works. Unreadable files are dropped with a toast.
- `FORMAT_VERSION` 4: rule 13 tells Claude to make a NEW text file in "ZugDesk inbox" when asked "send it to ZugDesk", never to edit other files.
- **Add at once: built 21 Dec 2026 (owner: "after synch I don't want to do any clicking")**, on by default. `autoAdd` in `pages/claude-import.js`, called by
  `sync.checkInbox`; same `buildModel` / `saveAll` as the preview, one file at a time, toast with Undo. `unsure(m)` lists what makes an update wait on Home
  (with its reason). Lines under Unclear do not hold it back; they are kept in History. Settings: `settings.online-inbox-ask`. Simpler than 3b: no 7-day Undo list.
- **`FORMAT_VERSION` 5:** `[Date]` has `Status:` and `Text:`, and may lack the time or the day if it Happened (`when` = '' or only the day). In Single Mode a
  [Date] with a new single or a saved idea starts the shidduch (`markStarts`); No is saved after the dates.
- The whole-block note has `fromClaude: true`: History and the person's Notes tab only, never the notes on Home.
- **Held (owner, 29 Nov 2026):** `[Change]` (changing a saved field): only after the inbox works on the real phone.
- **Not checked by the owner first:** the 5-minute check (Claude makes a Drive file from the phone). The owner chose to build without it.

### What S8a added (built 28 Nov 2026)

- Files: `js/sync-sheets.js` (column lists `COLUMNS`, `toRow`, `call`, `chunks`), `js/sync.js` (settings, `syncNow`, `start`; `SCRIPT_VERSION = 1`),
  `pages/settings-online.js` (Settings section `settings.online…`), `sync/zugdesk-sheet.gs` (the Apps Script, `VERSION = 1`, key placeholder `PASTE_KEY_HERE`).
  `app.js` starts sync in Single Mode only. `store.SYNC_KEY` / `store.turnOffSync()` (Reset, Import with Replace).
- Script actions: `ping`, `state`, `write`, and `publish` (sent once at the end of a Sync that wrote anything): rebuilds the text file
  "ZugDesk for Claude" in the Drive folder "ZugDesk" (every tab as CSV in one file). The file id is kept in the script's properties.
- A background question (other device / safety stop) is kept in the sync settings and shown in Settings with "Send from this phone" / "Make it match" or "No, switch off".
  A background error shows one small toast; the same error is not repeated.
- Known limit: a …Name / …Names column is refreshed only when that row itself changes (a renamed contact keeps its old name in other tabs' rows until they change).
- Tested with a fake web app (Playwright, all of section 5 except the real-phone round). **Not tested yet:** a real Google sheet and the owner's filter
  (both script.google.com and script.googleusercontent.com must pass), and Sheets keeping `=1+1`, `0044 …`, `052-…` as text: owner's phone round.

**Later (not now):** `profile` and shares in the sheet; Shadchan Mode's own sheet; other users ("Make a copy" link); getting the data back **from** the sheet
(would need a full exact copy of each record in the sheet and a three-way compare: do not build it as "newest wins"); a locked online copy
(Supabase or own mailbox) if privacy is needed.

## 13. Plan for S9: phone and computer in step automatically (S9a built 29 Nov 2026; S9b built 29 Nov 2026; S9c not built; owner asked 28 Nov 2026; Fable review)

"Read CLAUDE.md. Build S9a from build-notes section 13." builds **S9a only**. Use Opus.
Owner's setup state (28 Nov 2026): sheet "zugdesk eliyahu" made, S8a script deployed from the **PC** (PC key), Test connection OK,
tabs made. The PC has no real data; the **phone** holds the real records and is not connected yet. The phone hand-over waits for S9a's join code.

**Choice: one locked backup file in the owner's Drive, through the same Apps Script; each device pulls, runs the existing Merge, pushes.**
Rejected: a per-record change log (would rewrite every write in store.js); the sheet tabs two-way (section 12 already rejected it);
Google sign-in / Drive appDataFolder (Cloud project, hourly tokens), WebRTC (both online at once), Supabase/Firebase (breaks "own Google only").

### S9a
- **Script v2** (`VERSION = 2`), under the existing lock: `syncHead` → `{ rev, schema, serverTime }`; `syncGet` → the locked file;
  `syncPut({ baseRev, blob })` refused if `rev` moved (the device pulls, merges and tries again). The file lives in Drive (folder "ZugDesk"),
  not in script properties (too small). Keep the S8a actions.
- **Each device**: on open, back to front after 5 min, ~30 s after a change (same triggers as `sync.js`): `syncHead`; new `rev` → get, unlock,
  `importAll(json, 'merge', { skipPrefs: true })`; anything changed here since the last push → `exportAll({ files: false })`, lock, put.
  Offline = waits. One round at a time.
- **Keys**: the script keeps one `KEY`. The phone shows a **connection code** (address and key); the PC "Join my phone" pastes it instead of
  making its own key (`ensureKey`). A separate **sync password**, typed once per device; the device keeps only a non-extractable `CryptoKey`
  in its own small IndexedDB, never in a backup. Needs a `lockWithKey` variant in backup.js (`lock()` makes a new salt each time).
- **Conflicts**: whole-record "changed last wins", as Merge today (ties go to the file, so both devices end the same). If the local copy changed
  since this device's last sync (its own clock) and the incoming copy differs, keep the losing copy in a **"Changed on both devices"** list with Restore.
- **Clock check**: compare with `serverTime`; more than ~2 minutes off → pause and say "This device's clock is wrong".
- **Merge side effects**: `importAll` needs a skip-prefs option (prefs, theme, mode stay per device). Its `'*'` emit would make S8a run on the PC:
  keep S8a's one-sender rule (phone only sends to the sheet).
- **First join**: if the PC has only demo records, Replace; otherwise offer a backup file first, then Merge. An older app never pushes
  (`validateBackup` refuses a newer file → "update the app").
- **Not synced**: prefs, S8a settings, attachments and voice notes (S9c).
- Settings: "Keep my devices the same" (off by default), sync password, "Add another device" (shows the code), "Join my phone", last synced, plain errors.
  Every element a `data-id`. Tests: Playwright with a fake web app as in S8a (two browser contexts = two devices).

### S9b
Erase-forever carry-over fix (`loadInto` checks `erased` only when the record is missing here: when the erased mark is newer than the local copy,
move it to Recently deleted); dated copies in Drive (about 14 daily) with "go back to yesterday"; Shadchan Mode status text.

### What S9b added (built 29 Nov 2026)

- Erase fix in `store.loadInto` (Merge): a record still here, not deleted, whose `erased` mark is newer than its `updatedAt` and that the
  incoming file did not overwrite → put in Recently deleted (`deletedAt`, batch `del_erased_<time>`), **its `updatedAt` kept**, so the other device
  never takes it back. Restore gives it a new time (then it wins, as with any restore).
- Daily copies (script v3, in `syncPut`): the first save each day also writes "ZugDesk copy <yyyy-MM-dd>.json" into "ZugDesk/Daily copies";
  older than 14 days → bin. A copy failing never stops a sync. Opened with Import backup + sync password (same shape as a locked backup).
  **Left out (owner):** a "go back to yesterday" button (the other device would merge today's records straight back).
- One section in Settings: `pages/settings-online.js` "Online (my Google)" puts together the S9a parts (`settings-devices.js` now exports
  `devicesParts`), the sheet copy as a tick-box `settings.online-claude-copy`, one status line, one `settings.online-sync`, Connection details,
  Daily copies help, and Claude's updates line. Main switch `settings.online-switch` = device sync. Shadchan Mode status text: `settings.online-shadchan`.
- One sheet sender rule dropped: with device sync on, `sync.js` asks no "another device" question, and the sheet is sent only right after a good
  device round (`afterDeviceRound`; its own triggers sleep), so a device never sends before it took the other device's changes.

### S9c (optional)
Attachments and voice notes: one locked Drive file per attachment, uploaded once.

Note from the review: section 11's "something erased for good can come back" is mostly out of date (`meta.erased` is remembered and joined on Merge).

**Owner's setup once (after S9a):** PC: Copy the script → paste into Apps Script → Deploy → Manage deployments → pencil → New version.
Phone: switch on "Keep my devices the same", choose a sync password (write it down), "Add another device" → copy the code.
PC: "Join my phone" → paste the code → password → confirm.

### What S9a added (built 29 Nov 2026)

- Files: `js/devsync.js` (settings, rounds, triggers, the key, the "Changed on both devices" list), `pages/settings-devices.js`
  (Settings section `settings.devices…`, both modes). `app.js` starts it in **both** modes (the file holds both). Script `VERSION = 2`:
  `syncHead` → `{ rev, schema, device, at, serverTime }`, `syncGet` → `{ rev, blob }`, `syncPut({ baseRev, blob, schema, device })` → `{ rev }` or
  `{ ok:false, error:'moved', rev }`. The file is "ZugDesk sync (locked)" in Drive folder "ZugDesk"; rev, file id, schema in script properties.
  The S8a sheet part needs only v1; device sync says "script is old" below v2.
- Address and key: the **same** as the online copy (`zugdesk.sync.single`). Connection code = `ZUGDESK-JOIN-1:` + base64 of `{ a, k }`;
  "Join with a code" writes them into the S8a settings (with a question if this device had another sheet). "New key" on one device breaks the others
  until they join again (said in the New key dialog).
- Password: `backup.js` `keyForSync` (PBKDF2 once, not extractable), `lockWithKey` / `unlockWithKey`. The file has the same shape as a locked backup
  (plus `sync: 1`), so Import backup opens it with the sync password. The salt belongs to the file; the device keeps `{ key, salt }` in its own
  IndexedDB `zugdesk-devsync` (store `kv`). A file with another salt, or a key that does not open it → key dropped, "Type the sync password".
  "Choose a new password" (forgot it) starts the file again from this device's records (`startOver`).
- Own settings `zugdesk.devsync`: `on, lastRev, lastAt, dirty, device, error, note, needPassword`. `dirty` is set by any store change except the
  sync's own import (`from: 'devsync'`). Round: head (clock check ±2 min against `serverTime`) → rev moved: get, unlock, `validateBackup` (newer → stop,
  never push), `importAll(json, 'merge', { skipPrefs, since: lastAt, from: 'devsync' })` → dirty or file empty: `exportForSync` (no files, no demo, no prefs),
  lock, put; refused (`moved`) → pull, merge, try again (3 tries). `lastAt` = the round's start time.
- store.js: `importAll(…, { skipPrefs, since, from })` returns `changed` and `clashes`; meta rows no longer count as keptHere; a devsync import that changed
  nothing does not emit (so S8a does not resend the sheet). `exportForSync`, `ownRecordCount`, `restoreCopy(db, store, rec)`, `DEVSYNC_KEY`.
  `turnOffSync()` (Reset, Import with Replace) also switches device sync off and resets `lastRev` / `lastAt` (the next switch-on is a fresh join).
- Clash rule: a record changed here after `lastAt` **and** in the file after `lastAt`, with a different `updatedAt`: the loser is kept in
  "Changed on both devices" (max 200) with Restore (new time, so it wins next round). Meta is not checked.
- First join (the file exists): own records (not demo) → "Make a backup first" / "Go on without"; only demo → "Take the demo out?". Then Merge.
- Runs: 2 s after open, back to front after 5 min, 30 s after a change, when online, and every 5 min while visible (one small `syncHead`).
- Tested with a fake web app, two browser contexts (scratch test, not in the repo). **Not tested yet:** the real script on Google, the owner's filter,
  a large real file (size and time), iPhone Safari keeping the CryptoKey.
