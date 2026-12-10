create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;

create table public.catalogue_refresh_nights (
  pacific_night date primary key,
  started_at timestamptz not null,
  finished_at timestamptz,
  holder text not null
);

alter table public.catalogue_refresh_nights enable row level security;

revoke all on table public.catalogue_refresh_nights from public, anon, authenticated, service_role;

create function public.catalogue_refresh_due(p_now timestamptz default now())
returns boolean
language sql
stable
set search_path = ''
as $$
  select (p_now at time zone 'America/Los_Angeles')::time >= time '22:00'
    and (p_now at time zone 'America/Los_Angeles')::time < time '22:30';
$$;

create function public.catalogue_refresh_dispatch_request()
returns table (url text, body jsonb)
language sql
immutable
set search_path = ''
as $$
  select
    'https://api.github.com/repos/justinbguo/graham-watch/actions/workflows/refresh.yml/dispatches'::text,
    '{"ref":"main","inputs":{"force":"false"}}'::jsonb;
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
    'url', req.url,
    'body', req.body,
    'token_set', exists (
      select 1
      from vault.decrypted_secrets as secret
      where secret.name = 'github_actions_dispatch_token'
        and nullif(btrim(secret.decrypted_secret), '') is not null
    )
  )
  from public.catalogue_refresh_dispatch_request() as req;
$$;

create function public.claim_catalogue_refresh(
  p_force boolean,
  p_holder text,
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  night date;
  claimed public.catalogue_refresh_nights%rowtype;
begin
  if p_holder is null or btrim(p_holder) = '' then
    raise exception 'catalogue refresh holder is empty' using errcode = '22023';
  end if;

  night := case
    when (p_now at time zone 'America/Los_Angeles')::time >= time '22:00'
      then (p_now at time zone 'America/Los_Angeles')::date
    else ((p_now at time zone 'America/Los_Angeles')::date - 1)
  end;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(night::text, 0));

  select *
  into claimed
  from public.catalogue_refresh_nights
  where pacific_night = night
  for update;

  if not found then
    insert into public.catalogue_refresh_nights (pacific_night, started_at, finished_at, holder)
    values (night, p_now, null, p_holder);
    return jsonb_build_object('run', true, 'pacific_night', night, 'reason', 'claimed');
  end if;

  if coalesce(p_force, false) then
    update public.catalogue_refresh_nights
    set started_at = p_now, finished_at = null, holder = p_holder
    where pacific_night = night;
    return jsonb_build_object('run', true, 'pacific_night', night, 'reason', 'forced');
  end if;

  if claimed.finished_at is not null then
    return jsonb_build_object('run', false, 'pacific_night', night, 'reason', 'finished');
  end if;

  if claimed.started_at > p_now - interval '5 hours' then
    return jsonb_build_object('run', false, 'pacific_night', night, 'reason', 'in_progress');
  end if;

  update public.catalogue_refresh_nights
  set started_at = p_now, holder = p_holder
  where pacific_night = night;
  return jsonb_build_object('run', true, 'pacific_night', night, 'reason', 'took_over');
end;
$$;

create function public.finish_catalogue_refresh(p_night date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.catalogue_refresh_nights
  set finished_at = now()
  where pacific_night = p_night
    and finished_at is null;
end;
$$;

create function public.dispatch_catalogue_refresh()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  token text;
  req record;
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

  select request.url, request.body
  into req
  from public.catalogue_refresh_dispatch_request() as request;

  select net.http_post(
    req.url,
    req.body,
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
revoke all on function public.catalogue_refresh_dispatch_request() from public, anon, authenticated;
revoke all on function public.catalogue_refresh_dispatch_preview() from public, anon, authenticated;
revoke all on function public.claim_catalogue_refresh(boolean, text, timestamptz) from public, anon, authenticated;
revoke all on function public.finish_catalogue_refresh(date) from public, anon, authenticated;
revoke all on function public.dispatch_catalogue_refresh() from public, anon, authenticated, service_role;

grant execute on function public.catalogue_refresh_due(timestamptz) to service_role;
grant execute on function public.catalogue_refresh_dispatch_request() to service_role;
grant execute on function public.catalogue_refresh_dispatch_preview() to service_role;
grant execute on function public.claim_catalogue_refresh(boolean, text, timestamptz) to service_role;
grant execute on function public.finish_catalogue_refresh(date) to service_role;
grant execute on function public.dispatch_catalogue_refresh() to postgres;

do $$
begin
  if to_regprocedure('net.http_post(text, jsonb, jsonb, jsonb, integer)') is null then
    raise exception 'pg_net http_post is not available';
  end if;
  if to_regprocedure('cron.schedule(text, text, text)') is null then
    raise exception 'pg_cron schedule is not available';
  end if;
end
$$;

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
