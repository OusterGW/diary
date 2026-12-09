-- Единые настройки приложения (расписание звонков и перемен на все дни).
create table if not exists public.app_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);

alter table public.app_settings enable row level security;

drop policy if exists "Authenticated can read app settings" on public.app_settings;
create policy "Authenticated can read app settings"
  on public.app_settings
  for select
  to authenticated
  using (true);

drop policy if exists "Only super_admin can insert app settings" on public.app_settings;
create policy "Only super_admin can insert app settings"
  on public.app_settings
  for insert
  to authenticated
  with check (
    exists (
      select 1
      from public.profiles p
      where p.id = auth.uid()
        and p.role = 'super_admin'
    )
  );

drop policy if exists "Only super_admin can update app settings" on public.app_settings;
create policy "Only super_admin can update app settings"
  on public.app_settings
  for update
  to authenticated
  using (
    exists (
      select 1
      from public.profiles p
      where p.id = auth.uid()
        and p.role = 'super_admin'
    )
  )
  with check (
    exists (
      select 1
      from public.profiles p
      where p.id = auth.uid()
        and p.role = 'super_admin'
    )
  );
