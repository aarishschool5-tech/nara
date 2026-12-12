# Getting Nara into the App Store

This is the checklist for shipping Nara as an iPhone app with the Nara Plus subscription.
The code side is done; most steps below are accounts and settings only you can create.

Plus is sold two ways, and both unlock the same thing:

- **In the iPhone app:** Apple in-app purchase, through RevenueCat. Apple requires this for digital subscriptions.
- **On the website:** a RevenueCat Web Purchase Link, paid with Stripe.

RevenueCat tells Supabase who has Plus (through the `revenuecat-webhook` function), and the app reads it from the `subscriptions` table. A person who subscribes on the web has Plus in the app too, and the other way round, as long as they log in with the same account.

---

## Part 1 · Accounts (start now, some take days)

1. **Apple Developer Program** — developer.apple.com/programs, $99 a year.
   - As an individual, your own name shows as the seller on the App Store.
   - As a company (an LLC), the company name shows. You need a free D-U-N-S number first, which can take 1–2 weeks.
2. **A Mac with Xcode** (free from the Mac App Store). If you don't have a Mac, a cloud build service such as Codemagic can build and upload the app for you.
3. **RevenueCat** — app.revenuecat.com, free until you earn $2,500 a month.
4. **Stripe** — stripe.com, only needed for selling Plus on the website.
5. **Support email:** `naraskin.app@gmail.com` (already shown on the Support, Privacy and Terms pages). Check it every few days.

## Part 2 · Decide two names

- **Bundle ID:** `com.aarishsharma.nara` (already set in the project). It can never change after you create the app.
- **App Store name:** "Nara" may already be taken; Apple will tell you when you create the app. Alternatives: "Nara Skin", "Nara: Skin Routine".

## Part 3 · App Store Connect

1. **Certificates, Identifiers & Profiles → Identifiers → +**: register your bundle ID. Turn on **In-App Purchase** (and **Push Notifications**, for later).
2. **App Store Connect → Apps → +**: create the app with that bundle ID.
3. **Agreements, Tax, and Banking**: accept the **Paid Applications** agreement and add your bank and tax details. Subscriptions won't work until this is done.
4. **Your app → Subscriptions**: create a subscription group called `Nara Plus`, with two subscriptions:

   | Product ID | Duration | Price |
   |---|---|---|
   | `nara_plus_monthly` | 1 month | $4.99 |
   | `nara_plus_yearly` | 1 year | $39.99 |

   Each needs a display name, a description and a review screenshot (a screenshot of the Nara Plus screen works).
5. **Users and Access → Integrations → In-App Purchase**: create an **In-App Purchase key** and download the `.p8` file. RevenueCat needs it. Keep the file private.
6. Optional but recommended: join the **App Store Small Business Program**, so Apple takes 15% instead of 30%.
7. **For reminders: Certificates, Identifiers & Profiles → Keys → +**: name it "Nara push", tick **Apple Push Notifications service (APNs)**, and download the `.p8` file (Apple lets you download it only once). Note the **Key ID** shown next to it, and your **Team ID** (top right of the developer site, under your name). Keep the `.p8` file private.

## Part 4 · RevenueCat

1. Create a project called **Nara**.
2. **Add an App Store app**: enter your bundle ID and upload the `.p8` In-App Purchase key from Part 3.
3. **Products**: import `nara_plus_monthly` and `nara_plus_yearly`.
4. **Entitlements → +**: create one called exactly **`plus`**, and attach both products.
5. **Offerings**: make sure the **default** offering is the current one, with a **Monthly** package (`nara_plus_monthly`) and an **Annual** package (`nara_plus_yearly`).
6. **API keys**: copy the **Apple public SDK key** (starts with `appl_`). It goes in `config.js` as `PLUS.IOS_API_KEY`. It's safe to share with me.
7. **API keys → + New secret key** (v1): this is the **secret** key, starting with `sk_`. Never paste it in chat or in `config.js`; it goes only into Supabase (Part 5).
8. **For the website (optional):**
   - **Add a Web Billing app** and connect your Stripe account.
   - Create web versions of the two products and attach them to the `plus` entitlement.
   - **Web Purchase Links → +** for the default offering. Set the success redirect to:
     `https://aarishschool5-tech.github.io/nara/#/plus/welcome`
   - Copy the link (it looks like `https://pay.rev.cat/...`). It goes in `config.js` as `PLUS.WEB_PURCHASE_LINK`, and it's safe to share.
9. **Integrations → Webhooks → +**:
   - URL: `https://gtncwponbeyvppolrhvi.supabase.co/functions/v1/revenuecat-webhook`
   - Authorization header: make up a long random password (the VAPID tool's "cron secret" button makes a good one). Save it; it goes into Supabase as `REVENUECAT_WEBHOOK_AUTH`. Don't paste it in chat.

## Part 5 · Supabase

1. **SQL Editor**: run all of `supabase/plus.sql`. It creates the `subscriptions` table, which only the person themselves can read and only the webhook can write.
2. **Edge Functions → Secrets**, add:
   - `REVENUECAT_SECRET_KEY` = the `sk_` key from Part 4, step 7
   - `REVENUECAT_WEBHOOK_AUTH` = the webhook password from Part 4, step 9
3. **Edge Functions → Deploy a new function → Via Editor**: name it `revenuecat-webhook`, paste in `supabase/functions/revenuecat-webhook/index.ts`, and **Deploy**. Then in its settings turn **Verify JWT off** (RevenueCat can't send a Supabase login; the webhook password protects it instead).
4. In RevenueCat's webhook page, click **Send test event**. In Supabase, **Edge Functions → revenuecat-webhook → Logs** should show a `200`.
5. **iPhone reminders:**
   - **SQL Editor:** run all of `supabase/setup.sql` again. It's safe to re-run, and adds the column that marks iPhone devices.
   - **Edge Functions → Secrets**, add:
     - `APNS_KEY_ID` = the Key ID from Part 3, step 7
     - `APNS_TEAM_ID` = your Team ID
     - `APNS_BUNDLE_ID` = `com.aarishsharma.nara`
     - `APNS_PRIVATE_KEY` = the whole contents of the `.p8` file, including the `-----BEGIN PRIVATE KEY-----` and `-----END PRIVATE KEY-----` lines. Open it in TextEdit to copy it.
   - **Edge Functions → send-reminders → Code:** paste in the new `supabase/functions/send-reminders/index.ts` and **Deploy** (Verify JWT stays off).
   - Test from the iPhone app: **Settings → Reminders**, turn them on, then **Send a test reminder**.
6. **Before real users:** upgrade Nara's Supabase project to **Pro** ($25 a month). Free projects pause after a week without activity, which would lock people out, and Pro adds daily backups.

## Part 6 · Build the iPhone app (on the Mac)

```bash
git clone https://github.com/aarishschool5-tech/nara.git
```

```bash
cd nara
```

```bash
npm install
```

```bash
npm run ios:sync
```

```bash
npm run ios:open
```

`ios:sync` copies the app into the iPhone project and switches off the testing tools (the Demo and testing panel and "Unlock Nara Plus on this device"), which Apple would reject in a store build. Run it again every time the web code changes.

In Xcode:

1. Click **App** in the left sidebar → **Signing & Capabilities** → choose your **Team**, and check the bundle ID matches.
2. Click **+ Capability** and add **In-App Purchase** and **Push Notifications**.
3. Plug in your iPhone, pick it at the top, and press **Run** to try it.
4. To test buying Plus without paying, use a **Sandbox account** (App Store Connect → Users and Access → Sandbox).
5. When it works: **Product → Archive → Distribute App → App Store Connect → Upload**.

## Part 6b · Building without a Mac (Codemagic)

Codemagic builds the app on its own Macs from GitHub, signs it with your Apple account and sends it to TestFlight. The project is already set up for it (`codemagic.yaml`). The free plan includes 500 build minutes a month, and one build takes about 15–20 minutes.

1. **App Store Connect API key** (lets Codemagic sign and upload for you): App Store Connect → **Users and Access → Integrations → App Store Connect API → Team Keys → +**. Name `Codemagic`, access **App Manager**. Download the `.p8` (only once), and note its **Key ID** and the **Issuer ID** at the top of the page. Keep the file private.
2. **Codemagic account:** codemagic.io → sign up **with GitHub**, and allow access to the `nara` repository. Then **Add application → GitHub → nara**. It finds `codemagic.yaml` on its own.
3. **Connect Apple:** Codemagic → **Team settings** (or Personal account) → **Integrations → Developer Portal → Connect**. Name it exactly **`Nara`**, enter the Issuer ID and Key ID, and upload the `.p8` from step 1.
4. **Signing certificate:** Codemagic → **Code signing identities → iOS certificates → Generate certificate**. Choose the `Nara` key and **Apple Distribution**. Save the password it shows somewhere private.
5. **Provisioning profile:** developer.apple.com → **Profiles → +** → **App Store Connect** (under Distribution) → App ID `com.aarishsharma.nara` → pick the certificate Codemagic just made → name it `Nara App Store` → Generate. Then in Codemagic → **Code signing identities → iOS provisioning profiles → Fetch profiles**, tick `Nara App Store` and download it into Codemagic.
6. **Build:** Codemagic → Nara → **Start new build** → workflow **Nara iPhone → TestFlight** → Start.
7. **TestFlight:** about 15 minutes after the build finishes, it appears in App Store Connect → your app → **TestFlight**. Create an **Internal Testing** group, add yourself, and install the **TestFlight** app on your iPhone. Nara shows up there.

To test purchases without paying, add a **Sandbox** tester (App Store Connect → Users and Access → Sandbox) and sign in with it when the purchase sheet appears. To ship a new version, push to GitHub and press Start new build again.

## Part 7 · Submitting

In App Store Connect, fill in:

- **Screenshots** for 6.9" and 6.5" iPhones (Home, Routine, Results, Learn, Nara Plus).
- **Description, keywords, subtitle, category** (Health & Fitness, or Lifestyle).
- **Privacy Policy URL:** `https://aarishschool5-tech.github.io/nara/privacy.html`
- **Support URL:** `https://aarishschool5-tech.github.io/nara/support.html`
- **Terms of Use (EULA):** add `https://aarishschool5-tech.github.io/nara/terms.html` to the description, or use Apple's standard EULA.
- **App Privacy ("nutrition label"):** Contact Info (name, email) and Purchases are collected, linked to the user, used for App Functionality, and not used for tracking. Health data (skin conditions) and photos stay on the device, so they are not "collected" in Apple's sense.
- **Age rating:** answer the questionnaire; with no user-to-user content, Nara should rate 4+. Your own Terms still require users to be 13 or older.
- **Review notes:** give Apple a test account (email and password) that has finished the quiz, and say: "Nara Plus is available from Ask → Current routine analysis, or Profile → Settings → Nara Plus. Use a sandbox account to test the subscription."
- **Attach the two subscriptions** to this version, so they're reviewed together.

Review usually takes 1–3 days. Common reasons for rejection, already handled in the code:

- Paywall shows price, length, auto-renewal, and links to Terms and Privacy ✔
- Restore purchases button ✔
- Account deletion inside the app (Settings → Delete all my data) ✔
- No free unlock of paid features in the store build ✔
- Works without being a plain website: camera, offline use, routine tracking ✔

## Already set up in the iPhone project

- **App icon:** the N monogram at 1024 × 1024 (Xcode makes the other sizes from it).
- **Launch screen:** plain eggshell, so it flows straight into Nara's own start-up animation.
- **Portrait only** and **light appearance**, so the app never rotates and never switches to dark mode.
- **iPhone only.** iPad isn't offered, so Apple won't ask for iPad screenshots.
- **Camera and photo permission messages**, which Apple requires before the camera opens.
- **Export compliance** answered ("no non-exempt encryption"), so you skip that question on every upload.
- **Reminders through Apple's push service** (APNs), once the Part 5 secrets are added.

## What's still to build (Phase 2)

- **Ask Nara** (the AI chat), Product check and the conflict checker.
- **Backup and sync** of routines and check-ins across phones.

## Things to have a lawyer look at

`privacy.html` and `terms.html` are solid starting drafts, not legal advice. Before launch, have a lawyer review them, especially:

- the consumer health data section (Washington's My Health My Data Act and similar state laws),
- users aged 13–17,
- your business name and address, which should be added once you have them.
