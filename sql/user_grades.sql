-- Личные оценки ученика для Калькулятора оценок (1 компактная JSONB-строка на пользователя)
create table if not exists public.user_grades (
  user_id uuid primary key default auth.uid() references public.profiles(id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create or replace function public.set_user_grades_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_user_grades_updated_at on public.user_grades;
create trigger trg_user_grades_updated_at
  before update on public.user_grades
  for each row
  execute function public.set_user_grades_updated_at();

alter table public.user_grades enable row level security;

grant select, insert, update, delete on public.user_grades to authenticated;

drop policy if exists "Users can view own grades" on public.user_grades;
create policy "Users can view own grades" on public.user_grades
  for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Users can insert own grades" on public.user_grades;
create policy "Users can insert own grades" on public.user_grades
  for insert to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "Users can update own grades" on public.user_grades;
create policy "Users can update own grades" on public.user_grades
  for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can delete own grades" on public.user_grades;
create policy "Users can delete own grades" on public.user_grades
  for delete to authenticated
  using (auth.uid() = user_id);
