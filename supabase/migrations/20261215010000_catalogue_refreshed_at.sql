create function public.catalogue_refreshed_at()
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select max(r.finished_at)
  from public.refresh_runs r
  where r.ok
    and not r.skipped;
$$;

revoke all on function public.catalogue_refreshed_at() from public;
grant execute on function public.catalogue_refreshed_at() to anon, authenticated, service_role;
