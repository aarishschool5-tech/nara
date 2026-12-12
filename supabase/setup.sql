-- Nara · Supabase setup. Run once in the SQL Editor of your NEW Nara project (not LockedIn Fitness).
-- Safe to re-run.

-- 1) Push reminder subscriptions. Only reminder settings live here: never health data.
create table if not exists public.push_subscriptions (
  id            bigint generated always as identity primary key,
  user_id       uuid not null default auth.uid() references auth.users (id) on delete cascade,
  endpoint      text not null unique,
  p256dh        text not null,
  auth          text not null,
  timezone      text not null default 'UTC',
  am_enabled    boolean not null default true,
  am_time       time not null default '08:00',
  pm_enabled    boolean not null default true,
  pm_time       time not null default '21:30',
  last_am_sent  date,
  last_pm_sent  date,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists push_subscriptions_user_id_idx on public.push_subscriptions (user_id);

alter table public.push_subscriptions enable row level security;

drop policy if exists "Read own reminders"   on public.push_subscriptions;
drop policy if exists "Add own reminders"    on public.push_subscriptions;
drop policy if exists "Change own reminders" on public.push_subscriptions;
drop policy if exists "Delete own reminders" on public.push_subscriptions;
create policy "Read own reminders"   on public.push_subscriptions for select to authenticated using ((select auth.uid()) = user_id);
create policy "Add own reminders"    on public.push_subscriptions for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "Change own reminders" on public.push_subscriptions for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "Delete own reminders" on public.push_subscriptions for delete to authenticated using ((select auth.uid()) = user_id);

revoke all on public.push_subscriptions from anon;
grant select, insert, update, delete on public.push_subscriptions to authenticated;
grant all on public.push_subscriptions to service_role;

-- 2) Let a signed-in user delete their own account ("Delete all my data" in Settings).
--    Deleting the user also deletes their reminder rows (on delete cascade).
create or replace function public.delete_user()
returns void
language sql
security definer
set search_path = ''
as $$
  delete from auth.users where id = auth.uid();
$$;
revoke execute on function public.delete_user() from public, anon;
grant execute on function public.delete_user() to authenticated;

-- 3) iPhone app reminders (added in 1.7.0). Apple push tokens are stored as endpoint 'apns:<token>'.
alter table public.push_subscriptions add column if not exists platform text not null default 'web';
