# WhatsApp: putting your function on Google (owner's guide)

This is the small program that sits between WhatsApp (Meta) and ZugDesk. It runs in **your own** Google account.
You do this once, on a computer. About 30 minutes.

**Honest note:** the code was tested here against a pretend WhatsApp and Google's own function runner, but not on a
real Google account (that needs you). Google sometimes renames buttons; if a name below is a little different, pick
the closest one, or send me a screenshot.

**Order:** do parts 1 to 5 any time. Part 6 needs the ZugDesk key (Settings → WhatsApp → Connection → Copy key)
and three values from Meta: see the Meta guide, **`meta-setup.md`** (same folder). Until then the function just waits.

Cost: for one person's messages this stays inside Google's free amounts. Part 1 sets an alert at 1 dollar so you are
told if that ever changes.

---

**One key for all your devices.** Each device makes its own ZugDesk key, but the function accepts only one. Copy the key
from **one** device (the phone is best). On any other device, for example the computer: Settings → WhatsApp → Connection →
"Already set up on another device?" → paste it → **Use this key**.

---

## Part 1: a Google Cloud project with an alert

1. Open **console.cloud.google.com** and sign in with the Google account you use for ZugDesk.
2. At the top, click the project name → **New project**. Name: `zugdesk-whatsapp`. Click **Create**, then select it.
3. Google asks for a **billing account** (a card). This is needed even when everything stays free. Follow its steps.
4. Menu (☰) → **Billing** → **Budgets & alerts** → **Create budget**.
   Name: `ZugDesk`. Amount: `1` dollar. Leave the rest. **Finish**. You get an email if cost comes near 1 dollar.

## Part 2: the database (where messages are kept)

1. Menu → **Firestore** → **Create database**.
2. Database ID: leave `(default)`. Mode: **Native**. Location: **me-west1 (Tel Aviv)**.
3. Security rules: choose the **locked / production** option. **Create**.

## Part 3: the place for files (pictures, PDFs)

1. Menu → **Cloud Storage** → **Buckets** → **Create**.
2. Name: `zugdesk-wa-` followed by a few letters of your own, for example `zugdesk-wa-ek2026` (it must be a name
   nobody else has). **Write the name down**: you need it in part 6.
3. Location type: **Region** → **me-west1 (Tel Aviv)**. Storage class: **Standard**.
4. Leave **Enforce public access prevention** ticked. **Create**.

## Part 4: the function

1. Menu → **Cloud Run** → **Write a function** (it may be under **Deploy container** → **Function**).
2. Service name: `zugdesk-whatsapp`. Region: **me-west1 (Tel Aviv)**. Runtime: **Node.js 22**.
3. Authentication: **Allow public access** (also called "Allow unauthenticated invocations").
   This is needed so WhatsApp can reach it. Your messages stay protected: WhatsApp's calls are checked by a secret
   signature, and ZugDesk's calls by your key.
4. Open **Container(s), Volumes, Networking, Security** (the settings area) and set:
   Memory **512 MiB** · Request timeout **300** seconds · Minimum instances **0** · Maximum instances **2**.
5. Click **Create**. A code editor opens.

## Part 5: paste the code

The code is two files in the ZugDesk project on GitHub, folder `app/whatsapp/`.

1. In the editor, **Function entry point**: type `zugdeskWhatsapp` (exactly, capital W).
2. Click the file **index.js** on the left. Select everything in it, delete, and paste the whole of our `index.js`.
3. Click **package.json**. Select everything, delete, and paste the whole of our `package.json`.
4. Click **Save and redeploy**. Wait for the green tick (2 to 3 minutes).
5. At the top there is an address ending in `.run.app`. Open it in a new tab. You should see the words
   **ZugDesk WhatsApp**. That means the function is alive. **Copy this address**: ZugDesk and Meta both need it.

## Part 6: the settings (later, when you have the values)

Cloud Run → `zugdesk-whatsapp` → **Edit & deploy new revision** → tab **Variables & Secrets**.

Add these as **environment variables** (name on the left, value on the right):

| Name | Value |
|---|---|
| `BUCKET` | the bucket name from part 3 |
| `WA_PHONE_ID` | "Phone number ID" from Meta (a long number; not the phone number itself) |
| `WA_VERIFY_TOKEN` | any long word you make up, for example 20 random letters. You type the same word at Meta once. |

Add these three as **secrets** (click **Reference a secret** → **Create new secret**, and choose
"Exposed as environment variable" with the name below). If Google asks to **grant access** to the secret, click **Grant**.

| Name | Value |
|---|---|
| `APP_KEY` | the key from ZugDesk: Settings → WhatsApp → Copy key |
| `WA_TOKEN` | the permanent access token from Meta |
| `WA_APP_SECRET` | the "App secret" from Meta |

Click **Deploy**.

**Never** paste the token, the app secret or the key into a chat, an email or the ZugDesk app's notes. They live only here.

At Meta (the Meta guide explains where): the webhook address is your `.run.app` address followed by `/webhook`,
the verify token is the word you made up, and you tick the field **messages**.

Then in ZugDesk: Settings → WhatsApp → paste the `.run.app` address → **Test the connection**.

## When the code changes

I will tell you "copy the new function code". Then: Cloud Run → `zugdesk-whatsapp` → **Source** → **Edit source** →
paste the new `index.js` (and `package.json` if I say so) → **Save and redeploy**. Settings and messages stay.

## If something does not work

| What you see | What to do |
|---|---|
| The `.run.app` page shows an error, not "ZugDesk WhatsApp" | Part 5: check the entry point is `zugdeskWhatsapp` and both files were pasted whole. Open **Logs** and send me the red line. |
| ZugDesk says "The key does not match" | Part 6: copy the key from ZugDesk again into `APP_KEY`, then **Deploy**. |
| ZugDesk says "not fully set up", and names what is missing | Part 6: that name is empty or misspelled. |
| Meta says the webhook could not be verified | `WA_VERIFY_TOKEN` and the word typed at Meta must be the same; the address must end in `/webhook`. |
| Messages arrive but files do not open | The bucket name in `BUCKET` is wrong, or the function may not write to it: Cloud Storage → the bucket → **Permissions** → **Grant access** → the function's service account (shown on the function's **Security** tab) → role **Storage Object Admin**. |
| Logs say "permission denied" for Firestore | Menu → **IAM** → the same service account → add role **Cloud Datastore User**. |
