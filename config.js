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
};
