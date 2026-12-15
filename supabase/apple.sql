-- Nara · Sign in with Apple
-- Run once in Supabase → SQL Editor. Holds Apple's refresh token for each person who signed in with
-- Apple, so the apple-auth function can revoke it when they delete their account (Apple requires this).
-- Row Level Security is on with no policies: the app can never read it; only the function can.
create table if not exists public.apple_tokens (
  user_id uuid primary key references auth.users (id) on delete cascade,
  refresh_token text not null,
  updated_at timestamptz not null default now()
);
alter table public.apple_tokens enable row level security;
revoke all on public.apple_tokens from anon, authenticated;
