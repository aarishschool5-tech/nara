-- Nara · schedule the reminder sender every 15 minutes.
-- Before running: enable the pg_cron and pg_net extensions (Database → Extensions),
-- then replace YOUR_CRON_SECRET below.
select cron.schedule(
  'nara-send-reminders',
  '*/15 * * * *',
  $$
  select net.http_post(
    url     := 'https://gtncwponbeyvppolrhvi.supabase.co/functions/v1/send-reminders',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', 'YOUR_CRON_SECRET'),
    body    := '{}'::jsonb
  );
  $$
);

-- To stop reminders later:  select cron.unschedule('nara-send-reminders');
