// Nara · revenuecat-webhook Edge Function
// RevenueCat calls this whenever a subscription changes (purchase, renewal, cancellation,
// expiry, billing issue), from Apple, Google or web checkout. Rather than trusting the event body,
// it asks RevenueCat's API for the person's current entitlements and saves the result, so the
// subscriptions table always matches RevenueCat.
//
// Secrets (Edge Functions → Secrets):
//   REVENUECAT_WEBHOOK_AUTH  the exact Authorization header value you set on the webhook in RevenueCat
//   REVENUECAT_SECRET_KEY    RevenueCat secret API key (sk_...), Project settings → API keys
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided automatically.
// Deploy with "Verify JWT" OFF: RevenueCat authenticates with REVENUECAT_WEBHOOK_AUTH instead.
import { createClient } from 'npm:@supabase/supabase-js@2';

const ENTITLEMENTS = ['plus', 'nara_pro']; // RevenueCat entitlement IDs that mean Nara Plus
const AUTH = Deno.env.get('REVENUECAT_WEBHOOK_AUTH') ?? '';
const RC_KEY = Deno.env.get('REVENUECAT_SECRET_KEY') ?? '';
const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function sync(appUserId: string) {
  const res = await fetch(`https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(appUserId)}`, {
    headers: { Authorization: `Bearer ${RC_KEY}` },
  });
  if (!res.ok) throw new Error(`RevenueCat API ${res.status}: ${await res.text()}`);
  const { subscriber } = await res.json();
  const ents = subscriber?.entitlements ?? {};
  const ent = ENTITLEMENTS.map((k) => ents[k]).find(Boolean);
  const product = ent?.product_identifier ?? null;
  const sub = product ? subscriber?.subscriptions?.[product] : null;
  const expires = ent?.expires_date ?? null;
  const active = !!ent && (!expires || new Date(expires).getTime() > Date.now());
  const row = {
    user_id: appUserId,
    active,
    product,
    store: sub?.store ?? null,
    expires_at: expires,
    will_renew: sub ? !sub.unsubscribe_detected_at : null,
    management_url: subscriber?.management_url ?? null,
    updated_at: new Date().toISOString(),
  };
  const { error } = await db.from('subscriptions').upsert(row);
  if (error) throw error;
  return row;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  if (!AUTH || req.headers.get('Authorization') !== AUTH) return new Response('Unauthorized', { status: 401 });
  if (!RC_KEY) return new Response('REVENUECAT_SECRET_KEY is not set', { status: 500 });
  try {
    const { event } = await req.json();
    // Nara always uses the Supabase user id as the RevenueCat app user id. Anonymous ids
    // ($RCAnonymousID:...) are skipped; aliases cover a later sign-in.
    const ids = [event?.app_user_id, event?.original_app_user_id, ...(event?.aliases ?? [])].filter((x) => typeof x === 'string' && UUID.test(x));
    const unique = [...new Set(ids)];
    if (!unique.length) return Response.json({ skipped: true, type: event?.type });
    // Only ids that belong to a real Nara account. RevenueCat's "Send test event" uses a made-up id.
    const known = [];
    for (const id of unique) {
      const { data } = await db.auth.admin.getUserById(id);
      if (data?.user) known.push(id);
    }
    if (!known.length) {
      console.log(`${event?.type}: skipped, no Nara account for ${unique.join(', ')} (normal for test events)`);
      return Response.json({ skipped: true, reason: 'no matching Nara account', type: event?.type });
    }
    const rows = [];
    for (const id of known) rows.push(await sync(id));
    console.log(`${event?.type}: ${rows.map((r) => `${r.user_id} active=${r.active}`).join(', ')}`);
    return Response.json({ ok: true, type: event?.type, synced: rows.length });
  } catch (e) {
    console.error('revenuecat-webhook failed', e);
    // A 5xx makes RevenueCat retry later, which is what we want.
    return new Response((e as Error).message, { status: 500 });
  }
});
