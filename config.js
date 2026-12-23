/* Nara configuration. Fill these in after creating your Supabase project (see SUPABASE_SETUP.md).
 * All three values are PUBLIC by design and safe to commit:
 *  - the publishable (or legacy "anon") key can only do what your Row Level Security policies allow;
 *  - the VAPID public key only identifies your app to browsers' push services.
 * NEVER put the service_role / secret key, the VAPID private key or CRON_SECRET in this file.
 * Leave SUPABASE_URL empty to run Nara with on-device accounts only.
 */
window.NARA_CONFIG = {
  SUPABASE_URL: 'https://gtncwponbeyvppolrhvi.supabase.co',
  SUPABASE_KEY: 'sb_publishable_xXr3Nn6bsC4H_wq4iX44TA_a4Gvdh1P',
  VAPID_PUBLIC_KEY: 'BOS48hoV5sVXqnqqkZiYOdCqgommGI-muIX1aFHmZQ03b72Py46dtbqghWvKmgFi-_AC5SHvwF1sGMQ7CqjgP00',

  // Nara Plus (see APP_STORE.md). Both values are public by design.
  PLUS: {
    WEB_PURCHASE_LINK: 'https://pay.rev.cat/xrgoexmqmsokbkbz', // RevenueCat Web Purchase Link, e.g. 'https://pay.rev.cat/abcd1234' (web checkout)
    IOS_API_KEY: 'appl_YepDFmOtmgDnukgnVzdigIkfvts',       // RevenueCat Apple public SDK key, 'appl_...' (iPhone app in-app purchase)
    PRICE_MONTHLY: '$4.99',
    PRICE_YEARLY: '$39.99',
    PRICE_YEARLY_MONTHLY: '$3.33',
  },

  // Demo mode and the "Unlock Plus on this device" switch in Settings.
  // MUST be false in the App Store build: Apple rejects apps that unlock paid features for free.
  DEV_TOOLS: false,

  // Shown on the Support, Privacy and Terms pages. Required before App Store submission.
  SUPPORT_EMAIL: 'naraskin.app@gmail.com',

  // Where the website lives. The iPhone app opens Terms, Privacy and Support from here.
  SITE_URL: 'https://getnaraskinapp.github.io/',
  // The App Store page, once Nara is live. Until then the website shows "coming soon".
  APP_STORE_URL: '',
};

/* Nara's public address is getnaraskinapp.github.io. The old address (the GitHub account's own
 * site) forwards there, keeping the page and anything after #, so old links and email links
 * still work. The iPhone app runs from its own files and is never forwarded. */
(function () {
  var OLD = 'aarishschool5-tech.github.io', NEW = 'https://getnaraskinapp.github.io/';
  if (location.hostname !== OLD) return;
  var rest = location.pathname.replace(/^\/nara\/?/, '');
  location.replace(NEW + rest + location.search + location.hash);
})();
