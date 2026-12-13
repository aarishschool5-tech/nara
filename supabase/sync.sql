-- Nara · cross-device sync. Run once in Supabase → SQL Editor. Safe to re-run.
-- One row per person holding their Nara data (profile name and goals, quiz answers and results,
-- routine check-ins and streaks, product list, analyses, Ask Nara chat, settings), so logging in on
-- another phone or the website brings everything back.
-- NOT stored here: skin conditions (health data stays on the device) and photos (stay on the device).
-- Row Level Security: each signed-in person can read and write only their own row.

create table if not exists public.user_data (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  data       jsonb       not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  constraint user_data_size check (octet_length(data::text) < 1000000)  -- 1 MB per person
);

alter table public.user_data enable row level security;

drop policy if exists "Read own data"   on public.user_data;
drop policy if exists "Add own data"    on public.user_data;
drop policy if exists "Change own data" on public.user_data;
drop policy if exists "Delete own data" on public.user_data;
create policy "Read own data"   on public.user_data for select to authenticated using ((select auth.uid()) = user_id);
create policy "Add own data"    on public.user_data for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "Change own data" on public.user_data for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "Delete own data" on public.user_data for delete to authenticated using ((select auth.uid()) = user_id);

revoke all on public.user_data from anon, authenticated;
grant select, insert, update, delete on public.user_data to authenticated;
grant all on public.user_data to service_role;

-- The server sets the time of every save, so devices can tell which copy is newer.
create or replace function public.user_data_touch() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists user_data_touch on public.user_data;
create trigger user_data_touch before insert or update on public.user_data
  for each row execute function public.user_data_touch();
