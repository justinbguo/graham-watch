create or replace function public.operator_refresh_runs(p_days integer default 14)
returns table (
  id uuid,
  dealer_id uuid,
  dealer_name text,
  dealer_website text,
  dealer_permission public.dealer_permission,
  finished_at timestamptz,
  ok boolean,
  skipped boolean,
  fatal boolean,
  error text,
  found integer,
  changed integer,
  added integer,
  retired integer,
  relisted integer,
  published integer,
  skipped_listings integer,
  pending integer,
  complete boolean,
  http_status integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  window_days integer := least(greatest(coalesce(p_days, 14), 1), 90);
begin
  perform public.require_operator();

  return query
    select
      r.id,
      r.dealer_id,
      d.name,
      d.website,
      d.permission,
      r.finished_at,
      r.ok,
      r.skipped,
      r.fatal,
      r.error,
      r.found,
      r.changed,
      r.added,
      r.retired,
      r.relisted,
      r.published,
      r.skipped_listings,
      r.pending,
      r.complete,
      r.http_status
    from public.refresh_runs r
    join public.dealers d on d.id = r.dealer_id
    where r.finished_at >= now() - make_interval(days => window_days)
    order by r.finished_at desc, d.name asc
    limit 2000;
end;
$$;

revoke all on function public.operator_refresh_runs(integer) from public, anon;
grant execute on function public.operator_refresh_runs(integer) to authenticated, service_role;

create or replace function public.operator_shop_refresh_detail(
  p_dealer_id uuid,
  p_limit integer default 30
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  lim integer := least(greatest(coalesce(p_limit, 30), 1), 90);
  dealer_row jsonb;
  runs_json jsonb;
  holds_json jsonb;
  item_errors_json jsonb;
  inventory_json jsonb;
begin
  perform public.require_operator();

  select jsonb_build_object(
    'id', d.id,
    'name', d.name,
    'website', d.website,
    'permission', d.permission,
    'baselined_at', d.baselined_at,
    'last_synced_at', d.last_synced_at,
    'last_sync_complete', d.last_sync_complete,
    'last_sync_error', d.last_sync_error
  )
  into dealer_row
  from public.dealers d
  where d.id = p_dealer_id;

  if dealer_row is null then
    raise exception 'No such shop.' using errcode = 'P0002';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', r.id,
      'finished_at', r.finished_at,
      'ok', r.ok,
      'skipped', r.skipped,
      'fatal', r.fatal,
      'error', r.error,
      'found', r.found,
      'changed', r.changed,
      'added', r.added,
      'retired', r.retired,
      'relisted', r.relisted,
      'published', r.published,
      'skipped_listings', r.skipped_listings,
      'pending', r.pending,
      'complete', r.complete,
      'http_status', r.http_status
    )
    order by r.finished_at desc
  ), '[]'::jsonb)
  into runs_json
  from (
    select *
    from public.refresh_runs
    where dealer_id = p_dealer_id
    order by finished_at desc
    limit lim
  ) r;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'reason', grouped.reason,
      'live', grouped.live,
      'total', grouped.total
    )
    order by grouped.live desc, grouped.total desc, grouped.reason asc
  ), '[]'::jsonb)
  into holds_json
  from (
    select
      s.hold_reason as reason,
      count(*) filter (where s.available)::integer as live,
      count(*)::integer as total
    from public.source_items s
    where s.dealer_id = p_dealer_id
      and s.hold_reason is not null
    group by s.hold_reason
  ) grouped;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', s.id,
      'title', nullif(btrim(coalesce(s.raw ->> 'title', '')), ''),
      'source_url', s.source_url,
      'error', s.error,
      'available', s.available,
      'last_seen_at', s.last_seen_at
    )
    order by s.last_seen_at desc
  ), '[]'::jsonb)
  into item_errors_json
  from (
    select id, raw, source_url, error, available, last_seen_at
    from public.source_items
    where dealer_id = p_dealer_id
      and error is not null
    order by last_seen_at desc
    limit 25
  ) s;

  select jsonb_build_object(
    'published_live', coalesce(photos.published_listings, 0),
    'missing_photos', coalesce(photos.missing_photos, 0),
    'source_live', coalesce((
      select count(*)::integer
      from public.source_items s
      where s.dealer_id = p_dealer_id and s.available
    ), 0),
    'source_queued', coalesce((
      select count(*)::integer
      from public.source_items s
      where s.dealer_id = p_dealer_id
        and s.publish
        and s.listing_id is null
        and s.error is null
    ), 0),
    'source_failed', coalesce((
      select count(*)::integer
      from public.source_items s
      where s.dealer_id = p_dealer_id and s.error is not null
    ), 0),
    'holds', holds_json
  )
  into inventory_json
  from (select 1) anchor
  left join public.listing_photo_counts() photos on photos.dealer_id = p_dealer_id;

  return jsonb_build_object(
    'dealer', dealer_row,
    'runs', runs_json,
    'inventory', inventory_json,
    'item_errors', item_errors_json
  );
end;
$$;

revoke all on function public.operator_shop_refresh_detail(uuid, integer) from public, anon;
grant execute on function public.operator_shop_refresh_detail(uuid, integer) to authenticated, service_role;
