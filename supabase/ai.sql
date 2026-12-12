-- Nara · Ask Nara and routine analysis usage counts. Run once in the SQL Editor. Safe to re-run.
-- Only the nara-ai Edge Function (service role) reads or writes this table. It holds counts only:
-- never questions, answers or photos.
create table if not exists public.ai_usage (
  user_id    uuid not null references auth.users (id) on delete cascade,
  kind       text not null,          -- 'analysis' or 'chat'
  period     text not null,          -- 'YYYY-MM', or 'all' for lifetime totals
  count      integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (user_id, kind, period)
);

alter table public.ai_usage enable row level security;
-- No policies: signed-in users can't read or change it directly.
revoke all on public.ai_usage from anon, authenticated;
grant all on public.ai_usage to service_role;
