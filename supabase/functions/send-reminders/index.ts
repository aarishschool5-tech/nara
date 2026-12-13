// Nara · send-reminders Edge Function
// Called every 15 minutes by pg_cron (see supabase/cron.sql). Sends each subscriber their
// morning / evening routine reminder once per day, in their own time zone.
// Test mode: a signed-in user can POST {"test": true, "delay": 15} with their access token to get
// one test notification on their own devices, `delay` seconds later (0-30), so there's time to
// lock the phone first. Used by Settings → Reminders → Send a test reminder.
// Secrets needed (Edge Functions → Secrets): VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT, CRON_SECRET.
// For the iPhone app (Apple push): APNS_KEY_ID, APNS_TEAM_ID, APNS_PRIVATE_KEY (the whole .p8 file),
// APNS_BUNDLE_ID. Optional APNS_ENV = 'production' or 'sandbox'; when unset, production is tried
// first and sandbox (apps run straight from Xcode) second.
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided automatically.
import webpush from 'npm:web-push@3.6.7';
import { createClient } from 'npm:@supabase/supabase-js@2';

const CRON_SECRET = Deno.env.get('CRON_SECRET') ?? '';
// Checked per request (not at start-up) so a missing or mistyped secret produces a readable
// error instead of crashing the function before it can answer.
let vapidError = '';
try {
  // Forgiving: trims spaces and quotes, and adds the mailto: if only an email address was entered.
  let subject = (Deno.env.get('VAPID_SUBJECT') ?? '').trim().replace(/^["']|["']$/g, '').trim();
  if (/^[^\s@:]+@[^\s@]+\.[^\s@]+$/.test(subject)) subject = `mailto:${subject}`;
  if (!/^(mailto:|https:)/.test(subject)) throw new Error('VAPID_SUBJECT must start with mailto: (for example mailto:you@example.com).');
  if (!Deno.env.get('VAPID_PUBLIC_KEY')) throw new Error('VAPID_PUBLIC_KEY secret is missing.');
  if (!Deno.env.get('VAPID_PRIVATE_KEY')) throw new Error('VAPID_PRIVATE_KEY secret is missing.');
  webpush.setVapidDetails(subject, Deno.env.get('VAPID_PUBLIC_KEY')!, Deno.env.get('VAPID_PRIVATE_KEY')!);
} catch (e) {
  vapidError = (e as Error).message;
  console.error('VAPID setup failed:', vapidError);
}
const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});

// Generic on purpose: no names, skin types or health details ever appear on a lock screen.
const MESSAGES = {
  am: { title: 'Good morning', body: 'Cleanse, moisturize, SPF. Two quiet minutes for your skin.' },
  pm: { title: 'Evening routine', body: 'Take the day off your skin before bed.' },
};
const TEST_MESSAGE = { title: 'Test reminder', body: 'If you can see this, Nara reminders are working.', tag: 'nara-test', url: './#/settings' };
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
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

type Sub = { id: number; endpoint: string; p256dh: string; auth: string; platform?: string };
type Payload = { title: string; body: string; tag?: string; url?: string };
const isApple = (s: Sub) => s.platform === 'ios' || s.endpoint.startsWith('apns:');
const send = (s: Sub, payload: Payload) => {
  if (isApple(s)) return sendApns(s.endpoint.slice(5), payload);
  if (vapidError) throw Object.assign(new Error(vapidError), { statusCode: 0 });
  return webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload), { TTL: 3600 });
};
const gone = (e: unknown) => [404, 410].includes((e as { statusCode?: number }).statusCode ?? 0) || (e as { gone?: boolean }).gone === true;

/* ---- Apple push (APNs), token-based auth with the .p8 key ---- */
const APNS = {
  keyId: Deno.env.get('APNS_KEY_ID') ?? '',
  teamId: Deno.env.get('APNS_TEAM_ID') ?? '',
  key: (Deno.env.get('APNS_PRIVATE_KEY') ?? '').replace(/\\n/g, '\n'),
  bundle: Deno.env.get('APNS_BUNDLE_ID') ?? '',
  env: (Deno.env.get('APNS_ENV') ?? '').toLowerCase(),
};
const apnsError = () => (!APNS.keyId || !APNS.teamId || !APNS.key || !APNS.bundle)
  ? 'Apple push secrets are missing: APNS_KEY_ID, APNS_TEAM_ID, APNS_PRIVATE_KEY and APNS_BUNDLE_ID.' : '';
const b64u = (b: ArrayBuffer | Uint8Array | string) => {
  const bytes = typeof b === 'string' ? new TextEncoder().encode(b) : new Uint8Array(b);
  let str = ''; bytes.forEach((x) => (str += String.fromCharCode(x)));
  return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
let apnsJwt = { token: '', at: 0 };
async function apnsToken() {
  if (apnsJwt.token && Date.now() - apnsJwt.at < 45 * 60 * 1000) return apnsJwt.token; // Apple wants 20-60 min
  const der = Uint8Array.from(atob(APNS.key.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '')), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const iat = Math.floor(Date.now() / 1000);
  const unsigned = `${b64u(JSON.stringify({ alg: 'ES256', kid: APNS.keyId }))}.${b64u(JSON.stringify({ iss: APNS.teamId, iat }))}`;
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(unsigned));
  apnsJwt = { token: `${unsigned}.${b64u(sig)}`, at: Date.now() };
  return apnsJwt.token;
}
async function sendApns(deviceToken: string, p: Payload) {
  const err = apnsError();
  if (err) throw Object.assign(new Error(err), { statusCode: 0 });
  const hosts = APNS.env === 'sandbox' ? ['api.sandbox.push.apple.com']
    : APNS.env === 'production' ? ['api.push.apple.com'] : ['api.push.apple.com', 'api.sandbox.push.apple.com'];
  const body = JSON.stringify({ aps: { alert: { title: p.title, body: p.body }, sound: 'default', 'thread-id': p.tag ?? 'nara' }, url: p.url ?? '' });
  let last: { status: number; reason: string } = { status: 0, reason: '' };
  for (const host of hosts) {
    const r = await fetch(`https://${host}/3/device/${deviceToken}`, {
      method: 'POST', body,
      headers: {
        authorization: `bearer ${await apnsToken()}`, 'apns-topic': APNS.bundle, 'apns-push-type': 'alert',
        'apns-priority': '10', 'apns-expiration': String(Math.floor(Date.now() / 1000) + 3600),
        ...(p.tag ? { 'apns-collapse-id': p.tag } : {}), 'content-type': 'application/json',
      },
    });
    if (r.ok) return;
    const reason = (await r.json().catch(() => ({})))?.reason ?? '';
    last = { status: r.status, reason };
    if (reason !== 'BadDeviceToken') break; // wrong environment: try the next host
  }
  const goneNow = last.status === 410 || last.reason === 'Unregistered' || last.reason === 'BadDeviceToken';
  throw Object.assign(new Error(`APNs ${last.status} ${last.reason}`), { statusCode: last.status, gone: goneNow });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: CORS });

async function sendTest(req: Request) {
  let delay = 0, wait = false;
  try {
    const b = await req.json();
    delay = Math.max(0, Math.min(30, Math.round(Number(b?.delay) || 0)));
    wait = b?.wait === true; // the app waits for the result, so it can say what went wrong
  } catch { /* no body */ }
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data } = token ? await db.auth.getUser(token) : { data: { user: null } };
  const user = data?.user;
  if (!user) return new Response('Unauthorized', { status: 401, headers: CORS });
  const { data: subs, error } = await db.from('push_subscriptions').select('*').eq('user_id', user.id);
  if (error) return json({ error: 'db', message: error.message }, 500);
  const setupProblem = (subs ?? []).map((s) => (isApple(s) ? apnsError() : vapidError)).find(Boolean);
  if (setupProblem) return json({ error: 'setup', message: setupProblem }, 500);

  const deliver = async () => {
    if (delay) await sleep(delay * 1000);
    let sent = 0, failed = 0;
    const results: { platform: string; ok: boolean; status?: number; reason?: string }[] = [];
    for (const s of subs ?? []) {
      const platform = isApple(s) ? 'ios' : 'web';
      try { await send(s, TEST_MESSAGE); sent++; results.push({ platform, ok: true }); }
      catch (e) {
        if (gone(e)) await db.from('push_subscriptions').delete().eq('id', s.id);
        failed++;
        const status = (e as { statusCode?: number }).statusCode ?? 0, reason = (e as Error).message;
        results.push({ platform, ok: false, status, reason });
        console.error(`test push failed (${platform})`, status, reason);
      }
    }
    console.log(`test push: ${sent} sent, ${failed} failed, after ${delay}s`, JSON.stringify(results));
    return { sent, failed, results };
  };

  if (wait || !delay || !subs?.length) return json({ test: true, devices: subs?.length ?? 0, ...(await deliver()) });
  // Answer now and keep the function alive in the background until the delayed send is done.
  // deno-lint-ignore no-explicit-any
  const rt = (globalThis as any).EdgeRuntime;
  if (rt?.waitUntil) { rt.waitUntil(deliver()); return json({ test: true, devices: subs.length, scheduled: true, delaySeconds: delay }); }
  return json({ test: true, devices: subs.length, ...(await deliver()) });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  try {
    return await handle(req);
  } catch (e) {
    console.error('send-reminders crashed', e);
    return json({ error: 'crash', message: (e as Error).message }, 500);
  }
});

async function handle(req: Request) {
  if (!CRON_SECRET || req.headers.get('x-cron-secret') !== CRON_SECRET) {
    return sendTest(req); // not the scheduler: only a signed-in user's own test is allowed
  }
  const { data: subs, error } = await db.from('push_subscriptions').select('*');
  if (error) return new Response(error.message, { status: 500 });
  if (vapidError) console.error('Web push is not set up:', vapidError);
  if (apnsError()) console.error('Apple push is not set up:', apnsError());

  let sent = 0, removed = 0, failed = 0;
  for (const s of subs ?? []) {
    let now;
    try { now = localNow(s.timezone || 'UTC'); } catch { now = localNow('UTC'); }
    for (const slot of ['am', 'pm'] as const) {
      if (!s[`${slot}_enabled`]) continue;
      const late = now.minutes - toMinutes(s[`${slot}_time`]);
      if (late < 0 || late > LATE_LIMIT_MIN || s[`last_${slot}_sent`] === now.date) continue;
      try {
        await send(s, { ...MESSAGES[slot], tag: `nara-${slot}`, url: './#/home' });
        await db.from('push_subscriptions').update({ [`last_${slot}_sent`]: now.date }).eq('id', s.id);
        sent++;
      } catch (e) {
        const status = (e as { statusCode?: number }).statusCode;
        if (gone(e)) { // subscription expired or the user revoked permission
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
}
