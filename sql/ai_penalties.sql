-- Прогрессивные блокировки за вопросы ИИ не по ДЗ / учёбе
create table if not exists public.ai_offtopic_penalties (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  strikes integer not null default 0,
  blocked_until timestamptz,
  last_reason text not null default '',
  updated_at timestamptz not null default now()
);

alter table public.ai_offtopic_penalties enable row level security;

grant select on public.ai_offtopic_penalties to authenticated;

drop policy if exists "Users can view own ai penalties" on public.ai_offtopic_penalties;
create policy "Users can view own ai penalties" on public.ai_offtopic_penalties
  for select to authenticated
  using (
    auth.uid() = user_id
    or exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.role in ('admin', 'super_admin')
    )
  );
