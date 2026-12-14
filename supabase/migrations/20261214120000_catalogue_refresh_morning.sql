create or replace function public.catalogue_refresh_due(p_now timestamptz default now())
returns boolean
language sql
stable
set search_path = ''
as $$
  select (p_now at time zone 'America/Los_Angeles')::time >= time '06:00'
    and (p_now at time zone 'America/Los_Angeles')::time < time '06:30';
$$;

do $$
begin
  if exists (select 1 from cron.job where jobname = 'catalogue-refresh-utc-5') then
    perform cron.unschedule('catalogue-refresh-utc-5');
  end if;
  if exists (select 1 from cron.job where jobname = 'catalogue-refresh-utc-6') then
    perform cron.unschedule('catalogue-refresh-utc-6');
  end if;
end;
$$;

select cron.schedule(
  'catalogue-refresh-utc-13',
  '0 13 * * *',
  'select public.dispatch_catalogue_refresh()'
);

select cron.schedule(
  'catalogue-refresh-utc-14',
  '0 14 * * *',
  'select public.dispatch_catalogue_refresh()'
);
