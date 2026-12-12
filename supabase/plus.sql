-- Nara Plus: subscription status. Run this once in Supabase → SQL Editor (after setup.sql).
-- Only the revenuecat-webhook Edge Function (service role) writes here. Each signed-in person can
-- read their own row and nothing else; nobody can grant themselves Plus from the app.

create table if not exists public.subscriptions (
  user_id        uuid primary key references auth.users (id) on delete cascade,
  active         boolean     not null default false,
  product        text,                 -- e.g. nara_plus_monthly
  store          text,                 -- app_store, stripe, play_store, rc_billing ...
  expires_at     timestamptz,          -- null = lifetime / no expiry
  will_renew     boolean,
  management_url text,                 -- where this person manages or cancels
  updated_at     timestamptz not null default now()
);

alter table public.subscriptions enable row level security;

drop policy if exists "read own subscription" on public.subscriptions;
create policy "read own subscription" on public.subscriptions
  for select to authenticated using (user_id = auth.uid());

revoke all on public.subscriptions from anon, authenticated;
grant select on public.subscriptions to authenticated;
grant all on public.subscriptions to service_role;
