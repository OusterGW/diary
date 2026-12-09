-- Возвращает список UUID пользователей, которые ещё не подтвердили email.
-- Доступно только администраторам и главному админу.
create or replace function public.get_unconfirmed_user_ids()
returns table (user_id uuid)
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  if not exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and p.role in ('admin', 'super_admin')
  ) then
    return;
  end if;

  return query
  select u.id as user_id
  from auth.users u
  where u.email_confirmed_at is null;
end;
$$;

revoke all on function public.get_unconfirmed_user_ids() from public;
grant execute on function public.get_unconfirmed_user_ids() to authenticated;
