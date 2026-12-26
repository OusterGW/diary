-- Идемпотентная миграция для исправления багов (#1, #6, #9) и усиления безопасности
-- Выполните этот скрипт один раз в Supabase SQL Editor.

-- 1. Баг #1: гарантируем временные метки в user_completions для точного недельного сброса между устройствами
alter table public.user_completions
  add column if not exists created_at timestamptz not null default now();

alter table public.user_completions
  add column if not exists updated_at timestamptz not null default now();

create or replace function public.set_user_completions_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_user_completions_updated_at on public.user_completions;
create trigger trg_user_completions_updated_at
  before update on public.user_completions
  for each row
  execute function public.set_user_completions_updated_at();

-- 2. Баг #9: добавляем avatar_color (если ещё не добавлен) и закрываем email от чтения через клиентский SELECT
alter table public.profiles
  add column if not exists avatar_color text;

drop function if exists public.check_email_registered(text);

do $$
declare
  cols text;
begin
  select string_agg(quote_ident(column_name), ', ' order by ordinal_position)
    into cols
  from information_schema.columns
  where table_schema = 'public'
    and table_name = 'profiles'
    and column_name <> 'email';

  if cols is not null and cols <> '' then
    revoke select on table public.profiles from anon, authenticated;
    execute format('grant select (%s) on table public.profiles to authenticated', cols);
  end if;
end $$;

-- 3. Баг #6: включаем Supabase Realtime для всех ключевых таблиц
do $$
declare
  tbl text;
  tables text[] := array[
    'lessons',
    'announcements',
    'homework_requests',
    'bug_reports',
    'bug_comments',
    'app_settings',
    'profiles'
  ];
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach tbl in array tables loop
      if exists (
        select 1
        from information_schema.tables
        where table_schema = 'public'
          and table_name = tbl
      ) and not exists (
        select 1
        from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = tbl
      ) then
        execute format('alter publication supabase_realtime add table public.%I', tbl);
      end if;
    end loop;
  end if;
end $$;
