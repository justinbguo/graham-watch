alter table public.source_items drop constraint source_items_hold_reason_check;

alter table public.source_items
  add constraint source_items_hold_reason_check
  check (
    hold_reason is null
    or hold_reason in ('strap', 'accessory', 'clock', 'not_a_watch', 'modern', 'refinished_dial', 'undated')
  );

drop index public.source_items_held_listing_idx;

create index source_items_held_listing_idx
  on public.source_items (dealer_id, listing_id)
  where hold_reason is not null
    and hold_reason not in ('modern', 'refinished_dial', 'undated')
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
      and s.hold_reason not in ('modern', 'refinished_dial', 'undated')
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

