create extension if not exists vector with schema extensions;

create table public.wcag_guidance (
  criterion text primary key,
  title text not null,
  level text not null check (level in ('A', 'AA')),
  guidance text not null,
  source_url text not null,
  understanding_url text,
  embedding extensions.vector(384) not null
);

alter table public.wcag_guidance enable row level security;
revoke all on public.wcag_guidance from anon, authenticated;
grant select on public.wcag_guidance to authenticated;
grant select, insert, update on public.wcag_guidance to service_role;

create policy "Authenticated auditors read public WCAG guidance"
  on public.wcag_guidance for select to authenticated using (true);

create function public.match_wcag_guidance(
  query_embedding extensions.vector(384),
  criteria text[]
)
returns table (
  criterion text, title text, level text, guidance text,
  source_url text, understanding_url text
)
language sql
stable
security invoker
set search_path = public, extensions
as $$
  select w.criterion, w.title, w.level, w.guidance, w.source_url, w.understanding_url
  from public.wcag_guidance as w
  where w.criterion = any(criteria)
  order by w.embedding <=> query_embedding, w.criterion
  limit 3;
$$;

revoke all on function public.match_wcag_guidance(extensions.vector, text[]) from public, anon;
grant execute on function public.match_wcag_guidance(extensions.vector, text[]) to authenticated;
