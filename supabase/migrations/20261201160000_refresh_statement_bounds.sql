create index source_items_queued_hold_idx
  on public.source_items (dealer_id, id)
  where publish and hold_reason is not null;

create index source_items_dealer_seen_idx
  on public.source_items (dealer_id, last_seen_at, id);

create index source_items_held_listing_idx
  on public.source_items (dealer_id, listing_id)
  where hold_reason is not null
    and hold_reason is distinct from 'modern'
    and listing_id is not null;

create or replace function public.sync_source_availability(
  p_dealer_id uuid,
  p_seen_ids uuid[],
  p_read_complete boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  retired integer := 0;
  relisted integer := 0;
  missing_n integer := 0;
  held_n integer := 0;
  sweep_cap integer := 100;
  read_stamp timestamptz;
  read_stamp_end timestamptz;
begin
  if (select auth.uid()) is not null and not public.controls_dealer(p_dealer_id) then
    raise exception 'You do not manage that shop.' using errcode = '42501';
  end if;

  perform set_config('graham.sync', 'on', true);

  with judged as (
    select
      s.listing_id,
      s.available,
      l.sold_at as was_sold,
      l.sold_source as was_source
    from public.source_items s
    join public.listings l on l.id = s.listing_id
    where s.dealer_id = p_dealer_id
      and s.id = any (p_seen_ids)
  ),
  swept as (
    update public.listings l
    set
      availability_checked_at = now(),
      sold_at = case
        when not j.available and j.was_sold is null then now()
        when j.available
          and j.was_source in ('feed_unavailable', 'missing_from_catalog')
          then null
        else l.sold_at
      end,
      sold_source = case
        when not j.available and j.was_sold is null then 'feed_unavailable'
        when j.available
          and j.was_source in ('feed_unavailable', 'missing_from_catalog')
          then null
        else l.sold_source
      end
    from judged j
    where l.id = j.listing_id
    returning
      (not j.available and j.was_sold is null) as retired_now,
      (
        j.available
        and j.was_source in ('feed_unavailable', 'missing_from_catalog')
      ) as relisted_now
  )
  select
    count(*) filter (where retired_now),
    count(*) filter (where relisted_now)
  into retired, relisted
  from swept;

  if p_read_complete then
    select min(s.last_seen_at), max(s.last_seen_at)
      into read_stamp, read_stamp_end
    from public.source_items s
    where s.dealer_id = p_dealer_id
      and s.id = any (p_seen_ids);

    if read_stamp is not null and read_stamp = read_stamp_end then
      with missing as (
        select s.listing_id
        from public.source_items s
        join public.listings l on l.id = s.listing_id
        where s.dealer_id = p_dealer_id
          and s.listing_id is not null
          and s.last_seen_at < read_stamp
          and l.sold_at is null
        limit sweep_cap
      ),
      gone as (
        update public.listings l
        set
          availability_checked_at = now(),
          sold_at = now(),
          sold_source = 'missing_from_catalog'
        from missing m
        where l.id = m.listing_id
        returning 1
      )
      select count(*) into missing_n from gone;
    else
      with missing as (
        select s.listing_id
        from public.source_items s
        join public.listings l on l.id = s.listing_id
        where s.dealer_id = p_dealer_id
          and s.listing_id is not null
          and not (s.id = any (p_seen_ids))
          and l.sold_at is null
        limit sweep_cap
      ),
      gone as (
        update public.listings l
        set
          availability_checked_at = now(),
          sold_at = now(),
          sold_source = 'missing_from_catalog'
        from missing m
        where l.id = m.listing_id
        returning 1
      )
      select count(*) into missing_n from gone;
    end if;
    retired := retired + coalesce(missing_n, 0);
  end if;

  with held as (
    select s.listing_id
    from public.source_items s
    join public.listings l on l.id = s.listing_id
    where s.dealer_id = p_dealer_id
      and s.hold_reason is not null
      and s.hold_reason is distinct from 'modern'
      and l.sold_at is null
      and l.sold_source is distinct from 'dealer'
    limit sweep_cap
  ),
  withdrawn as (
    update public.listings l
    set
      availability_checked_at = now(),
      sold_at = now(),
      sold_source = 'not_a_watch'
    from held h
    where l.id = h.listing_id
    returning 1
  )
  select count(*) into held_n from withdrawn;
  retired := retired + coalesce(held_n, 0);

  return jsonb_build_object(
    'retired', retired,
    'relisted', relisted,
    'pending', coalesce(missing_n, 0) >= sweep_cap or coalesce(held_n, 0) >= sweep_cap
  );
end;
$$;

create or replace function public.adopt_existing_listings(p_dealer_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  adopted integer := 0;
  rec record;
  free_listing uuid[] := '{}';
  free_path text[] := '{}';
  free_created timestamptz[] := '{}';
begin
  if (select auth.uid()) is not null and not public.controls_dealer(p_dealer_id) then
    raise exception 'You do not manage that shop.' using errcode = '42501';
  end if;

  for rec in
    select l.id, l.created_at, public.url_path(l.source_url) as path
    from public.listings l
    where l.dealer_id = p_dealer_id
      and l.source_url is not null
    order by l.created_at, l.id
  loop
    if exists (
      select 1
      from public.source_items other
      where other.listing_id = rec.id
    ) then
      continue;
    end if;
    free_listing := free_listing || rec.id;
    free_path := free_path || rec.path;
    free_created := free_created || rec.created_at;
  end loop;

  if cardinality(free_listing) = 0 then
    return 0;
  end if;

  with paired as (
    select distinct on (s.id) s.id as source_item_id, f.listing_id
    from public.source_items s
    join unnest(free_listing, free_path, free_created) as f(listing_id, path, created_at)
      on f.path = public.url_path(s.source_url)
    where s.dealer_id = p_dealer_id
      and s.listing_id is null
    order by s.id, f.created_at
  ),
  linked as (
    update public.source_items s
    set listing_id = p.listing_id,
        publish = true
    from paired p
    where s.id = p.source_item_id
    returning s.id
  )
  select count(*) into adopted from linked;

  return adopted;
end;
$$;
