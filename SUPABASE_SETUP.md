# Setting up Supabase for Nara

This connects Nara's sign-up and log-in to Supabase and turns on push reminders. It takes about 20 minutes, entirely in the browser.

**What goes to Supabase:** email, password (stored by Supabase as a one-way hash), first name, a "13 or older" flag and, if the person turns reminders on, a push address, reminder times and a time zone.
**What never leaves the phone:** quiz answers, skin type, skin conditions, photos, check-ins, date of birth and goals.

> **Free plan notes.** This is your second free project, next to LockedIn Fitness. Each project has its own limits, so they don't eat into each other. Free projects **pause after about a week without activity**: Supabase emails you first, and you can restore a project from the dashboard. While Nara is paused, sign-ups, log-ins and reminders stop. Everything already on people's phones keeps working.

Dashboard menu names occasionally move. If something isn't exactly where described, use the dashboard's search.

---

## Part 1 · Create the project (5 min)

1. Go to **supabase.com/dashboard** → **New project**.
   - **Organization:** the same one as LockedIn Fitness is fine.
   - **Name:** `nara`
   - **Database password:** generate one and save it in your password manager. Nara itself never needs it.
   - **Region:** the one closest to you.
   - **Plan:** Free.
2. Wait for the project to finish setting up, about a minute.
3. Copy two values into **`config.js`** in this repo:
   - **`SUPABASE_URL`:** your project URL, `https://<project-ref>.supabase.co`. It's under the **Connect** button at the top, or **Project Settings → Data API**.
   - **`SUPABASE_KEY`:** under **Project Settings → API Keys**, copy the **publishable** key (starts with `sb_publishable_`). If you only see legacy keys, copy the **`anon` public** key.

   ⚠️ Never put the **secret** or **`service_role`** key in `config.js`. It bypasses all security and would be public on GitHub.

## Part 2 · Sign-in settings (3 min)

4. **Authentication → URL Configuration**
   - **Site URL:** `https://USERNAME.github.io/nara/`
   - **Redirect URLs:** add `https://USERNAME.github.io/nara/` and, for testing on your computer, `http://localhost:8080/`.

   These are where email links (confirmation, password reset) send people back to.
5. **Authentication → Sign In / Providers → Email.** Decide on **Confirm email**:
   - **Off (recommended while prototyping):** people are signed in as soon as they create an account.
   - **On:** people must click a link in their inbox first. Nara shows a "Check your inbox" screen and finishes signing them in when they open the link. Supabase's built-in email sender is meant for testing and only sends a few emails per hour. Before real users arrive, add your own email provider under **Authentication → Emails → SMTP Settings** (Resend and Postmark have free tiers).
6. *(Optional)* In the same email/password settings, set the **minimum password length to 8**, so it matches what the app asks for.

## Part 3 · Database (2 min)

7. Open **SQL Editor → New query**, paste the whole of **`supabase/setup.sql`**, and click **Run**. It creates:
   - the `push_subscriptions` table, with Row Level Security so each person can only see and change their own reminders;
   - a `delete_user()` function, so **Settings → Delete all my data** also deletes the account.

## Part 4 · Push reminders (10 min)

8. **Generate keys.** Open **`tools/vapid-keys.html`**, either from your live site (`https://USERNAME.github.io/nara/tools/vapid-keys.html`) or by running Nara locally. Click **Generate keys**. You get three values, made in your browser and never sent anywhere:
   - `VAPID_PUBLIC_KEY`: paste it into **`config.js`** as well.
   - `VAPID_PRIVATE_KEY`: **secret**.
   - `CRON_SECRET`: **secret**.

   Save all three in your password manager.
9. **Edge Functions → Secrets** (or **Project Settings → Edge Functions**). Add four secrets:

   | Name | Value |
   |---|---|
   | `VAPID_PUBLIC_KEY` | from step 8 |
   | `VAPID_PRIVATE_KEY` | from step 8 |
   | `VAPID_SUBJECT` | `mailto:` plus an email you own, e.g. `mailto:you@example.com` |
   | `CRON_SECRET` | from step 8 |

10. **Edge Functions → Deploy a new function → Via Editor.**
    - Name it exactly **`send-reminders`**.
    - Replace the sample code with the contents of **`supabase/functions/send-reminders/index.ts`** → **Deploy**.
    - Open the function's **Details / Settings** and turn **off "Verify JWT"** (also called "Enforce JWT Verification"). The function checks `CRON_SECRET` instead, because the scheduler doesn't sign in as a user.

    *If you prefer the command line:* `supabase functions deploy send-reminders --no-verify-jwt`
11. **Database → Extensions:** enable **`pg_cron`** and **`pg_net`**.
12. **SQL Editor → New query:** paste **`supabase/cron.sql`**, replace `YOUR_PROJECT_REF` (the part before `.supabase.co`) and `YOUR_CRON_SECRET`, then **Run**. The reminder sender now runs every 15 minutes.

## Part 5 · Publish and test

13. Commit and push `config.js` (and everything else) to `main`. GitHub Pages updates in a minute or two.
14. Test:
    - Open the site, create an account, and check **Authentication → Users** in Supabase: your user is there.
    - **Reminders on iPhone:** they work only after **Add to Home Screen** on iOS 16.4 or later. Open Nara from the home-screen icon, then turn them on. On Android Chrome and desktop browsers they work straight from the site.
    - In Nara: **Settings → Reminders → Routine reminders**, allow notifications, and set the morning time 2–3 minutes from now. Within about 15 minutes you should get "Good morning". Reminders are sent up to 2 hours late if the scheduler was busy, never early, and at most once a day per slot.
    - Quickest check: **Settings → Reminders → Send a test reminder** sends a real notification to your own devices 15 seconds after you tap it, so you have time to lock your phone first. If it says it couldn't reach the function, paste in the latest `index.ts`, deploy, keep **Verify JWT** off, and check **Edge Functions → send-reminders → Logs**. A missing or mistyped push secret is reported by name.
    - Check **Edge Functions → send-reminders → Logs** to see each run's result (`checked`, `sent`, `removed`, `failed`).

## Troubleshooting

| Symptom | Fix |
|---|---|
| "Couldn't reach the server" when signing up | Check `SUPABASE_URL` in `config.js` (no typo, starts with `https://`), and that the project isn't paused. |
| `Invalid API key` | `SUPABASE_KEY` is wrong or is the secret key. Use the publishable/anon key. |
| Email links open the site but you aren't signed in | Add the exact site URL, with the trailing `/`, to **Redirect URLs** (step 4). |
| Reminders toggle says "blocked" | Notification permission was denied. Re-allow it in the browser or phone settings for the site. |
| No reminder arrives | Check the function logs. A `401` means `CRON_SECRET` differs between the secret and `cron.sql`. `failed` counts usually mean the VAPID keys don't match `config.js`. |
| "Could not delete your account" | Re-run `supabase/setup.sql`, which creates the `delete_user` function. |

---

## Part 6 · Ask Nara and routine analysis (AI)

Both features call Claude, Anthropic's AI, through the `nara-ai` Edge Function. The Claude key lives only in Supabase; it is never in the app or on GitHub.

1. **Get a Claude API key.** Sign in at **console.anthropic.com** → **Billing**: add a card and buy some credit ($5–10 is plenty for testing). Then **API keys → Create key**, name it `nara`, and copy it (it starts with `sk-ant-`). Don't paste it in chat or in `config.js`.
2. **Supabase → SQL Editor:** run all of `supabase/ai.sql`. It creates the table that counts uses (counts only, never questions or photos).
3. **Edge Functions → Secrets**, add:
   - `ANTHROPIC_API_KEY` = the key from step 1
   - `AI_TESTERS` = your own email address (the one you log in to Nara with). This lets you use Ask Nara and unlimited analyses for testing without buying Plus. Separate several emails with commas.
   - Optional `AI_MODEL`: leave it out to use `claude-opus-5-5`. Set it to `claude-sonnet-5-5` to cut AI costs about in half.
4. **Edge Functions → Deploy a new function → Via Editor**: name it exactly `nara-ai`, paste in `supabase/functions/nara-ai/index.ts`, and **Deploy**. Then in its **Settings**, turn **Verify JWT off** (the function checks the login itself).
5. **Test** on the website: log in, go to **Settings → Demo and testing**, turn on **Unlock Nara Plus on this device**, then open **Ask** and ask a question. Run a routine analysis from the dark card at the top of Ask.

If something goes wrong, the app shows the reason (for example "the ANTHROPIC_API_KEY secret is missing"), and **Edge Functions → nara-ai → Logs** has the details.

**Limits** (set at the top of the function): free accounts get 1 routine analysis, ever. Plus gets 30 analyses and 300 Ask Nara messages a month.
