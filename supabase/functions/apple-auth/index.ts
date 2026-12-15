// Nara · apple-auth Edge Function
// Apple requires apps with Sign in with Apple to revoke Apple's access when someone deletes their account.
// That needs Apple's refresh token, which Apple only gives out in exchange for the one-time code from sign-in:
//   { action: 'store', code }  right after Sign in with Apple: swaps the code for a refresh token and keeps it
//   { action: 'revoke' }       before account deletion: tells Apple to revoke it, then forgets it
// The token is kept in the apple_tokens table, which only this function (service role) can read.
//
// Secrets (Edge Functions → Secrets):
//   APPLE_TEAM_ID      your Apple Developer Team ID (10 characters)
//   APPLE_KEY_ID       the Key ID of the "Sign in with Apple" key
//   APPLE_PRIVATE_KEY  the whole contents of that key's .p8 file, including the BEGIN/END lines
//   APPLE_CLIENT_ID    optional; defaults to the app's bundle ID, com.aarishsharma.nara
// Deploy with "Verify JWT" OFF: the function checks the user's token itself.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { importPKCS8, SignJWT } from 'npm:jose@5';

const TEAM_ID = Deno.env.get('APPLE_TEAM_ID')?.trim() ?? '';
const KEY_ID = Deno.env.get('APPLE_KEY_ID')?.trim() ?? '';
const PRIVATE_KEY = (Deno.env.get('APPLE_PRIVATE_KEY') ?? '').replace(/\\n/g, '\n').trim();
const CLIENT_ID = Deno.env.get('APPLE_CLIENT_ID')?.trim() || 'com.aarishsharma.nara';
const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: CORS });

/* Apple's "client secret" is a short-lived JWT signed with the .p8 key. */
async function clientSecret() {
  const key = await importPKCS8(PRIVATE_KEY, 'ES256');
  return new SignJWT({})
    .setProtectedHeader({ alg: 'ES256', kid: KEY_ID })
    .setIssuer(TEAM_ID).setSubject(CLIENT_ID).setAudience('https://appleid.apple.com')
    .setIssuedAt().setExpirationTime('5m')
    .sign(key);
}
async function apple(path: string, params: Record<string, string>) {
  const res = await fetch(`https://appleid.apple.com/auth/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: await clientSecret(), ...params }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Apple ${path} ${res.status}: ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : {};
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  try {
    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
    const { data: auth } = token ? await db.auth.getUser(token) : { data: { user: null } };
    const user = auth?.user;
    if (!user) return json({ error: 'Please log in again.' }, 401);
    if (!TEAM_ID || !KEY_ID || !PRIVATE_KEY) {
      console.log('apple-auth: APPLE_TEAM_ID, APPLE_KEY_ID or APPLE_PRIVATE_KEY is not set; skipping');
      return json({ ok: false, skipped: 'not set up' });
    }
    const body = await req.json().catch(() => ({}));

    if (body.action === 'store') {
      const code = String(body.code ?? '');
      if (!code) return json({ error: 'code missing' }, 400);
      const t = await apple('token', { code, grant_type: 'authorization_code' });
      if (!t.refresh_token) return json({ ok: false, reason: 'no refresh token from Apple' });
      const { error } = await db.from('apple_tokens').upsert({ user_id: user.id, refresh_token: t.refresh_token, updated_at: new Date().toISOString() });
      if (error) throw error;
      return json({ ok: true });
    }

    if (body.action === 'revoke') {
      const { data } = await db.from('apple_tokens').select('refresh_token').eq('user_id', user.id).maybeSingle();
      if (!data?.refresh_token) return json({ ok: true, revoked: false });
      await apple('revoke', { token: data.refresh_token, token_type_hint: 'refresh_token' });
      await db.from('apple_tokens').delete().eq('user_id', user.id);
      console.log(`apple-auth: revoked for ${user.id}`);
      return json({ ok: true, revoked: true });
    }

    return json({ error: 'unknown action' }, 400);
  } catch (e) {
    console.error('apple-auth failed', e);
    return json({ error: (e as Error).message }, 500);
  }
});
