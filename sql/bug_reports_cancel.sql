-- Разрешить автору бага отменять (помечать status = 'cancelled') свой собственный отчёт о баге,
-- а также расширить check constraint по status (если он задан), чтобы поддерживался 'cancelled'.
do $$
declare
  c_name text;
begin
  select conname into c_name
  from pg_constraint
  where conrelid = 'public.bug_reports'::regclass
    and contype = 'c'
    and pg_get_constraintdef(oid) ilike '%status%';
  if c_name is not null then
    execute 'alter table public.bug_reports drop constraint ' || quote_ident(c_name);
  end if;
end $$;

alter table public.bug_reports
  add constraint bug_reports_status_check
  check (status in ('pending', 'in_progress', 'resolved', 'cancelled'));

drop policy if exists "Users can cancel own bug reports" on public.bug_reports;
create policy "Users can cancel own bug reports" on public.bug_reports
  for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id and status = 'cancelled');
