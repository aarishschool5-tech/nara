// Nara · send-reminders Edge Function
// Called every 15 minutes by pg_cron (see supabase/cron.sql). Sends each subscriber their
// morning / evening routine reminder once per day, in their own time zone.
// Secrets needed (Edge Functions → Secrets): VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT, CRON_SECRET.
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided automatically.
import webpush from 'npm:web-push@3.6.7';
import { createClient } from 'npm:@supabase/supabase-js@2';

const CRON_SECRET = Deno.env.get('CRON_SECRET') ?? '';
webpush.setVapidDetails(
  Deno.env.get('VAPID_SUBJECT') ?? 'mailto:hello@example.com',
  Deno.env.get('VAPID_PUBLIC_KEY') ?? '',
  Deno.env.get('VAPID_PRIVATE_KEY') ?? '',
);
const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});

// Generic on purpose: no names, skin types or health details ever appear on a lock screen.
const MESSAGES = {
  am: { title: 'Good morning', body: 'Cleanse, moisturize, SPF. Two quiet minutes for your skin.' },
  pm: { title: 'Evening routine', body: 'Take the day off your skin before bed.' },
};
const LATE_LIMIT_MIN = 120; // don't send a reminder more than 2 hours late

function localNow(timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date());
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
  return { date: `${get('year')}-${get('month')}-${get('day')}`, minutes: Number(get('hour')) * 60 + Number(get('minute')) };
}
const toMinutes = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };

Deno.serve(async (req) => {
  if (!CRON_SECRET || req.headers.get('x-cron-secret') !== CRON_SECRET) {
    return new Response('Unauthorized', { status: 401 });
  }
  const { data: subs, error } = await db.from('push_subscriptions').select('*');
  if (error) return new Response(error.message, { status: 500 });

  let sent = 0, removed = 0, failed = 0;
  for (const s of subs ?? []) {
    let now;
    try { now = localNow(s.timezone || 'UTC'); } catch { now = localNow('UTC'); }
    for (const slot of ['am', 'pm'] as const) {
      if (!s[`${slot}_enabled`]) continue;
      const late = now.minutes - toMinutes(s[`${slot}_time`]);
      if (late < 0 || late > LATE_LIMIT_MIN || s[`last_${slot}_sent`] === now.date) continue;
      try {
        await webpush.sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          JSON.stringify({ ...MESSAGES[slot], tag: `nara-${slot}`, url: './#/home' }),
          { TTL: 3600 },
        );
        await db.from('push_subscriptions').update({ [`last_${slot}_sent`]: now.date }).eq('id', s.id);
        sent++;
      } catch (e) {
        const status = (e as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) { // subscription expired or the user revoked permission
          await db.from('push_subscriptions').delete().eq('id', s.id);
          removed++;
          break;
        }
        failed++;
        console.error('push failed', status, (e as Error).message);
      }
    }
  }
  return Response.json({ checked: subs?.length ?? 0, sent, removed, failed });
});
