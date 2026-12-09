-- Проверяет существование аккаунта по email перед отправкой письма сброса пароля.
create or replace function public.check_email_registered(target_email text)
returns boolean
language sql
security definer
set search_path = public, auth
as $$
  select exists (
    select 1
    from auth.users u
    where lower(u.email) = lower(trim(target_email))
  );
$$;

revoke all on function public.check_email_registered(text) from public;
grant execute on function public.check_email_registered(text) to anon, authenticated;
