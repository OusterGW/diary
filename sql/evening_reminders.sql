-- Таблица настроек вечерних напоминаний о ДЗ (выполнить один раз в Supabase SQL Editor)
create table if not exists public.evening_reminders (
  user_id uuid primary key default auth.uid() references public.profiles(id) on delete cascade,
  enabled boolean not null default false,
  remind_time text not null default '19:00',
  timezone text not null default '',
  utc_offset_min integer not null default 0,
  configured boolean not null default true,
  last_sent_date text,
  updated_at timestamptz not null default now(),
  constraint evening_reminders_time_format_chk check (remind_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
);

create index if not exists evening_reminders_enabled_idx
  on public.evening_reminders (enabled)
  where enabled = true;

alter table public.evening_reminders enable row level security;

grant select, insert, update, delete on public.evening_reminders to authenticated;

drop policy if exists "Users can view own evening reminder" on public.evening_reminders;
create policy "Users can view own evening reminder" on public.evening_reminders
  for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Users can insert own evening reminder" on public.evening_reminders;
create policy "Users can insert own evening reminder" on public.evening_reminders
  for insert to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "Users can update own evening reminder" on public.evening_reminders;
create policy "Users can update own evening reminder" on public.evening_reminders
  for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can delete own evening reminder" on public.evening_reminders;
create policy "Users can delete own evening reminder" on public.evening_reminders
  for delete to authenticated
  using (auth.uid() = user_id);

create or replace function public.set_evening_reminders_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_evening_reminders_updated_at on public.evening_reminders;
create trigger trg_evening_reminders_updated_at
  before update on public.evening_reminders
  for each row
  execute function public.set_evening_reminders_updated_at();

-- =========================================================================
-- АВТООТПРАВКА (pg_cron + pg_net)
-- Чтобы вечерние напоминания автоматически приходили каждые 5 минут:
-- 1. Включите расширения pg_cron и pg_net в Dashboard -> Database -> Extensions
-- 2. Раскомментируйте SQL ниже и замените <SERVICE_ROLE_KEY> на ваш service_role ключ
--    (или храните ключ в Supabase Vault как 'service_role_key').
-- =========================================================================
-- create extension if not exists pg_cron;
-- create extension if not exists pg_net;
--
-- select cron.unschedule('diary-evening-reminders')
-- where exists (select 1 from cron.job where jobname = 'diary-evening-reminders');
--
-- select cron.schedule(
--   'diary-evening-reminders',
--   '*/5 * * * *',
--   $$
--   select net.http_post(
--     url := 'https://cvjobvwcnuiplvwmvewv.supabase.co/functions/v1/send-hw-push',
--     headers := jsonb_build_object(
--       'Content-Type', 'application/json',
--       'Authorization', 'Bearer <SERVICE_ROLE_KEY>'
--     ),
--     body := '{"type":"evening_reminders"}'::jsonb
--   );
--   $$
-- );
