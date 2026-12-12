# NARA

*from naram — soft, smooth.*

Nara is a mobile-first skin care prototype: a skin-type quiz, a tailored AM/PM routine, a consistency streak and calendar, optional daily skin photos, and example products for your type.

It is a static Progressive Web App (PWA) in plain HTML, CSS and vanilla JavaScript, with no build step. **Sign-up, log-in and optional push reminders use Supabase** (see **[SUPABASE_SETUP.md](SUPABASE_SETUP.md)**). **Everything else stays on the device**: answers, results, skin conditions and check-ins in `localStorage` (keys under `nara:`), photos in IndexedDB. Fonts are self-hosted, no third-party scripts are loaded, and there are no analytics or trackers.

If `config.js` is left empty, Nara runs with on-device accounts only, which is handy for local testing.

```
index.html             App shell (strict Content-Security-Policy: same-origin only)
styles.css             All styles. The accent color is defined once as --accent
app.js                 Router, auth, quiz, results, dashboard, photos, reminders, settings. APP_VERSION lives here
config.js              Your Supabase URL, publishable key and VAPID public key (all public values)
products.js            Example products per skin type (not sponsored). Add `image` to show a real photo
learn.js               Learn tab content: research, habits and ingredients
manifest.webmanifest   PWA manifest
sw.js                  Service worker (network-first, self-updating)
icons/                 App icons ("N" monogram)
fonts/                 Cormorant Garamond + Inter (SIL Open Font License)
tools/vapid-keys.html  In-browser generator for push keys (setup only)
supabase/setup.sql     Tables, security rules and account deletion (run once in the SQL Editor)
supabase/cron.sql      Runs the reminder sender every 15 minutes
supabase/functions/send-reminders/index.ts   Edge Function that sends push reminders
SUPABASE_SETUP.md      Step-by-step Supabase setup
```

## Put it online with GitHub Pages (free)

1. **Create a GitHub repo named `nara`** and push these files to the `main` branch:
   ```bash
   cd nara
   git init
   git add .
   git commit -m "Nara 1.0.0"
   git branch -M main
   git remote add origin https://github.com/USERNAME/nara.git
   git push -u origin main
   ```
2. In the repo, go to **Settings → Pages**. Under **Source** choose **"Deploy from a branch"**, pick Branch **`main`**, folder **`/ (root)`**, then **Save**.
3. **Wait about 1 minute.** The app will be live at `https://USERNAME.github.io/nara/`.
4. **Add it to your home screen**
   - **iPhone:** open the link in **Safari** → tap **Share** → **"Add to Home Screen."**
   - **Android:** open it in **Chrome** → **⋮** menu → **"Add to Home screen"** or **"Install app."**
5. **Connect Supabase** for accounts and reminders: follow **[SUPABASE_SETUP.md](SUPABASE_SETUP.md)**.
6. **To update:** edit the files, bump `APP_VERSION` in `app.js` (for example `1.0.0` → `1.0.1`), commit, and push. The installed app updates itself the next time it's opened. The URL never changes.

## How auto-updating works

- `sw.js` uses **network-first** for HTML, JS, CSS, JSON and the manifest: it always tries the network (revalidating past the browser's HTTP cache), stores the fresh copy, and only falls back to the cache when offline. Fonts and icons are **cache-first**.
- The service worker is registered as `sw.js?v=APP_VERSION`, and the cache name is `nara-<version>`. Bumping `APP_VERSION` therefore installs a new worker, which calls `skipWaiting()` and `clients.claim()`, and deletes old caches.
- `app.js` calls `registration.update()` on every launch and whenever the app returns to the foreground. When the new worker takes control, the page reloads once (guarded against reload loops).
- Settings shows the current version and has a **Check for updates** button.

## Run it locally

Any static server works. Service workers need `https` or `localhost`:

```bash
cd nara
python3 -m http.server 8080
```

Then open `http://localhost:8080/`.

## Customizing

- **Accent color:** change `--accent` at the top of `styles.css`. The permitted choices are `#1F3A5F` (deep blue, default), `#D4A017` (golden yellow), `#9E1B32` (crimson red) or `#5B2A86` (purple). Use only one.
- **Products:** edit `products.js`. Each product's `flags` (`fragrance`, `acid`, `retinoid`, `alcohol`) are used to hide it for people whose skin conditions or sensitivity make it a poor fit.
- **Demo:** Settings → Demo mode fills three weeks of sample check-ins so you can preview the calendar and streak.

## Privacy notes for this prototype

- With Supabase configured, Supabase stores the account (email, first name, a 13+ flag, and the password as a one-way hash), plus, if switched on, reminder settings and a push address. Date of birth and goals stay on the device. Reminder messages are generic and never include health details.
- Without Supabase (empty `config.js`), passwords are stored on the device only as a salted hash (PBKDF2 with SHA-256, a random 16-byte salt and 150,000 iterations, via Web Crypto).
- Skin conditions are optional health data, collected only after a separate, unchecked-by-default consent. They are never transmitted. The page's Content-Security-Policy only allows connections to this site and `*.supabase.co`.
- Settings → Privacy offers **Withdraw consent and delete health info** and **Delete all my data**. With Supabase, the latter also deletes the account.
- Quiz results, photos and check-ins live on the device where they were made. Logging in on a new phone restores the account, but not that history.

Nara is not a medical service. For diagnosed conditions, follow your dermatologist's advice.

## iPhone app and Nara Plus

Nara is also packaged as an iPhone app with Capacitor, and sells the Nara Plus subscription through RevenueCat (Apple in-app purchase in the app, Stripe on the website). The full checklist, from Apple Developer account to submission, is in **[APP_STORE.md](APP_STORE.md)**.

- `npm run build` copies the web app into `www/` with the testing tools switched off.
- `npm run ios:sync` builds and copies it into the Xcode project in `ios/`.
- `supabase/plus.sql` and `supabase/functions/revenuecat-webhook/` keep each person's Plus status in Supabase.
- `privacy.html`, `terms.html` and `support.html` are the public pages Apple asks for. Set `SUPPORT_EMAIL` in `config.js` so they show a contact address.
