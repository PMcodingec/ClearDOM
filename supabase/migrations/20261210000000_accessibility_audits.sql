create table public.accessibility_audits (
  id uuid primary key,
  owner_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  url text not null check (length(url) <= 2048),
  status text not null default 'running' check (status in ('running', 'complete', 'error')),
  report jsonb,
  error text,
  created_at timestamptz not null default now()
);

create index accessibility_audits_owner_created
  on public.accessibility_audits (owner_id, created_at desc);

alter table public.accessibility_audits enable row level security;
revoke all on public.accessibility_audits from anon, authenticated;
grant select, insert, update (status, report, error) on public.accessibility_audits to authenticated;

create policy "Owners read their audits" on public.accessibility_audits
  for select to authenticated using (owner_id = (select auth.uid()));
create policy "Owners create their audits" on public.accessibility_audits
  for insert to authenticated with check (owner_id = (select auth.uid()));
create policy "Owners update their audits" on public.accessibility_audits
  for update to authenticated using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

alter publication supabase_realtime add table public.accessibility_audits;
