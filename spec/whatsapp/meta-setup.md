# WhatsApp: the Meta part (owner's guide)

This gets you a **free WhatsApp test number** from Meta and connects it to your Google function.
Do it once, on a computer. About 30 minutes. Do the Google guide (`setup.md`, parts 1 to 5) first.

**Honest note:** written from Meta's own pages, not clicked through with a real account. Meta often renames
buttons. If something looks different, pick the closest one or send me a screenshot.

You will collect **3 values** for the function's settings (Google guide, part 6):

| Function setting | Where it comes from (below) |
|---|---|
| `WA_PHONE_ID` | Step 3: "Phone number ID" |
| `WA_TOKEN` | Step 5: the permanent token |
| `WA_APP_SECRET` | Step 6: "App secret" |

Plus `WA_VERIFY_TOKEN`: a long word you make up yourself (Google guide, part 6). You type it at Meta in step 7.

**Never** paste the token or the app secret into a chat, an email or ZugDesk. Put them only into the function's secrets.

---

## Step 1: a Meta developer account
1. Open **developers.facebook.com** and log in with Facebook (any account you control).
2. If asked, click **Get started** and confirm your phone number and email.

## Step 2: make the app
1. Top right: **My Apps** → **Create app**.
2. App name: `ZugDesk`. Contact email: your own.
3. Use case: **Connect with customers through WhatsApp**. (If not shown: **Other** → type **Business**.)
4. Business portfolio: choose yours, or let Meta make a new one named `ZugDesk`.
5. **Create app**. Type your Facebook password if asked.

## Step 3: the free test number
1. Left menu: **WhatsApp** → **API Setup** (may be called **Quickstart** or **Getting started**).
2. Under **From** there is a test number given by Meta. It is free.
3. Under it, copy **Phone number ID** (a long number, **not** the phone number). This is `WA_PHONE_ID`.

## Step 4: your own phone on the "To" list
The test number can only write to up to 5 numbers you add here.
1. Same page, **To** → **Manage phone number list** → **Add phone number**.
2. Type your own WhatsApp number with the country code. Meta sends a code by WhatsApp; type it in.

## Step 5: a token that does not expire
The token shown on the API Setup page stops after 24 hours. Make a permanent one:
1. Open **business.facebook.com** → **Settings** (gear) → **Users** → **System users** → **Add**.
2. Name: `zugdesk`. Role: **Admin**. **Create system user**.
3. Click it → **Assign assets** → **Apps** → `ZugDesk` → turn on **Full control** → **Save**.
   Then **Assign assets** again → **WhatsApp accounts** → your test account → **Full control** → **Save**.
4. **Generate new token** → App: `ZugDesk` → Expiration: **Never** →
   tick **whatsapp_business_messaging** and **whatsapp_business_management** → **Generate token**.
5. Copy it straight into the function's secret `WA_TOKEN` (Google guide, part 6). Meta shows it only once.

## Step 6: the app secret
1. developers.facebook.com → your app → left menu **App settings** → **Basic**.
2. **App secret** → **Show** → type your password → copy it into the function's secret `WA_APP_SECRET`.

Now finish the Google guide part 6 (all settings in) and click **Deploy** there.

## Step 7: the webhook (how messages reach your function)
1. developers.facebook.com → your app → **WhatsApp** → **Configuration**.
2. **Webhook** → **Edit**.
   Callback URL: your `.run.app` address followed by `/webhook`, for example `https://zugdesk-whatsapp-abc123.me-west1.run.app/webhook`.
   Verify token: the word you made up (`WA_VERIFY_TOKEN`).
3. **Verify and save**. If it fails: see the table at the end.
4. **Webhook fields** → **Manage** → find **messages** → **Subscribe**.
5. Put the app in **Live** mode (switch at the top, or **Publish** in the left menu). Meta says some webhooks are not
   sent while an app is in **Dev** mode. If it asks for a privacy policy address, stop and ask me: I will make a small page for it.

## Step 8: test it
1. ZugDesk → **Settings → WhatsApp** → **Connection** → paste the `.run.app` address →
   **Copy key** (if you have not put the key into `APP_KEY` yet, do it now and Deploy) → **Test the connection**.
   It should say **Connected** and show the test number.
2. Switch on **WhatsApp**.
3. From your own phone's WhatsApp, send "Hello" to the test number. In ZugDesk tap **Messages** → **Check now**.
   Your message shows. Answer it from ZugDesk: it arrives on your phone.
4. Or: Settings → WhatsApp → **Send a test message** → type your own number (`00972…`). Meta's "Hello World" arrives.

## Cost
- Answers count only within 24 hours of their last message. Without a card at Meta, answers simply stop after the 1,000.
- Test number: free. No card needed at Meta for now.
- Later, with your real number (a later stage): getting messages is free, and so are the first 1,000 answers each month (Meta's rule since 1 October 2026);
  a template after 24 hours costs about 4 cents, and ZugDesk always asks first.
- The Google side has the 1 dollar alert from the Google guide, part 1.

## If something does not work

| What you see | What to do |
|---|---|
| "Verify and save" fails | The address must end in `/webhook`; the word must be exactly `WA_VERIFY_TOKEN`; the function must be deployed with that setting. |
| Test the connection: "WhatsApp refused it" | The token is wrong or expired: step 5 again, paste into `WA_TOKEN`, Deploy. |
| Test the connection: "Missing: …" | That setting is empty in the function (Google guide, part 6). |
| A message from your phone does not show | Step 7.4: **messages** must be subscribed. Step 7.5: the app must be **Live**. Then Settings → WhatsApp → status line. |
| A test message says "not in allowed list" | Step 4: add that number to the "To" list. |
