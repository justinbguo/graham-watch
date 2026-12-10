create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;

create function public.catalogue_refresh_due(p_now timestamptz default now())
returns boolean
language sql
stable
set search_path = ''
as $$
  select (p_now at time zone 'America/Los_Angeles')::time >= time '22:00'
    and (p_now at time zone 'America/Los_Angeles')::time < time '22:30';
$$;

create function public.catalogue_refresh_dispatch_preview()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'due', public.catalogue_refresh_due(),
    'url', 'https://api.github.com/repos/justinbguo/graham-watch/actions/workflows/refresh.yml/dispatches',
    'body', '{"ref":"main","inputs":{"force":"false"}}'::jsonb,
    'token_set', exists (
      select 1
      from vault.decrypted_secrets as secret
      where secret.name = 'github_actions_dispatch_token'
        and nullif(btrim(secret.decrypted_secret), '') is not null
    )
  );
$$;

create function public.dispatch_catalogue_refresh()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  token text;
  request_id bigint;
begin
  if not public.catalogue_refresh_due() then
    return null;
  end if;

  select secret.decrypted_secret
  into token
  from vault.decrypted_secrets as secret
  where secret.name = 'github_actions_dispatch_token'
  limit 1;

  if token is null or btrim(token) = '' then
    raise warning 'catalogue refresh dispatch skipped: github_actions_dispatch_token is missing';
    return null;
  end if;

  select net.http_post(
    'https://api.github.com/repos/justinbguo/graham-watch/actions/workflows/refresh.yml/dispatches',
    '{"ref":"main","inputs":{"force":"false"}}'::jsonb,
    '{}'::jsonb,
    jsonb_build_object(
      'Authorization', 'Bearer ' || token,
      'Accept', 'application/vnd.github+json',
      'User-Agent', 'graham-catalogue-refresh',
      'X-GitHub-Api-Version', '2022-11-28',
      'Content-Type', 'application/json'
    ),
    5000
  )
  into request_id;

  return request_id;
end;
$$;

revoke all on function public.catalogue_refresh_due(timestamptz) from public, anon, authenticated;
revoke all on function public.catalogue_refresh_dispatch_preview() from public, anon, authenticated;
revoke all on function public.dispatch_catalogue_refresh() from public, anon, authenticated, service_role;

grant execute on function public.catalogue_refresh_due(timestamptz) to service_role;
grant execute on function public.catalogue_refresh_dispatch_preview() to service_role;
grant execute on function public.dispatch_catalogue_refresh() to postgres;

select cron.schedule(
  'catalogue-refresh-utc-5',
  '0 5 * * *',
  'select public.dispatch_catalogue_refresh()'
);

select cron.schedule(
  'catalogue-refresh-utc-6',
  '0 6 * * *',
  'select public.dispatch_catalogue_refresh()'
);
