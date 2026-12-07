alter table public.source_items drop constraint source_items_hold_reason_check;

alter table public.source_items
  add constraint source_items_hold_reason_check
  check (
    hold_reason is null
    or hold_reason in ('strap', 'accessory', 'clock', 'not_a_watch', 'modern', 'refinished_dial', 'undated', 'under_33mm')
  );

drop index public.source_items_held_listing_idx;

create index source_items_held_listing_idx
  on public.source_items (dealer_id, listing_id)
  where hold_reason is not null
    and hold_reason not in ('modern', 'refinished_dial', 'undated', 'under_33mm')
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
      and s.hold_reason not in ('modern', 'refinished_dial', 'undated', 'under_33mm')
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

create or replace function public.listing_for_buyer(p_listing public.listings)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select not (
      coalesce(p_listing.brand_key, '') like 'rolex%'
      or lower(btrim(p_listing.brand)) ~ '^rolex([^a-z]|$)'
    )
    and (p_listing.year is null or p_listing.year <= 1985)
    and (p_listing.case_size_mm is null or p_listing.case_size_mm >= 33)
    and exists (
      select 1
      from public.dealers d
      where d.id = p_listing.dealer_id
        and d.permission = 'approved'
    );
$$;

update public.source_items as s
set hold_reason = 'under_33mm'
from public.listings as l
where l.id = s.listing_id
  and l.case_size_mm < 33
  and l.status = 'hidden';


create or replace function public.listing_matches(p_listing public.listings, p_spec jsonb)
returns boolean
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  spec jsonb := p_spec;
  query text;
  band jsonb;
  price_hit boolean;
  known boolean;
  preset_hit boolean;
begin
  if spec is null then
    return true;
  end if;
  if jsonb_typeof(spec) <> 'object' then
    raise exception 'filter spec must be an object' using errcode = '22023';
  end if;

  if spec ? 'brands' and spec -> 'brands' is not null and jsonb_typeof(spec -> 'brands') <> 'null' then
    if jsonb_typeof(spec -> 'brands') <> 'array' then
      raise exception 'filter brands must be a list' using errcode = '22023';
    end if;
    if jsonb_array_length(spec -> 'brands') > 0
      and not exists (
        select 1
        from jsonb_array_elements_text(spec -> 'brands') as wanted(value)
        where p_listing.brand_key = wanted.value
      )
    then
      return false;
    end if;
  end if;

  if spec ? 'dealers' and spec -> 'dealers' is not null and jsonb_typeof(spec -> 'dealers') <> 'null' then
    if jsonb_typeof(spec -> 'dealers') <> 'array' then
      raise exception 'filter dealers must be a list' using errcode = '22023';
    end if;
    if jsonb_array_length(spec -> 'dealers') > 0
      and not exists (
        select 1
        from jsonb_array_elements_text(spec -> 'dealers') as wanted(value)
        where lower(wanted.value) = lower(p_listing.dealer_id::text)
      )
    then
      return false;
    end if;
  end if;

  if spec ? 'styles' and spec -> 'styles' is not null and jsonb_typeof(spec -> 'styles') <> 'null' then
    if jsonb_typeof(spec -> 'styles') <> 'array' then
      raise exception 'filter styles must be a list' using errcode = '22023';
    end if;
    if jsonb_array_length(spec -> 'styles') > 0
      and not exists (
        select 1
        from jsonb_array_elements_text(spec -> 'styles') as wanted(value)
        where p_listing.style = wanted.value::public.watch_style
      )
    then
      return false;
    end if;
  end if;

  if spec ? 'materials' and spec -> 'materials' is not null and jsonb_typeof(spec -> 'materials') <> 'null' then
    if jsonb_typeof(spec -> 'materials') <> 'array' then
      raise exception 'filter materials must be a list' using errcode = '22023';
    end if;
    if jsonb_array_length(spec -> 'materials') > 0
      and not exists (
        select 1
        from jsonb_array_elements_text(spec -> 'materials') as wanted(value)
        where p_listing.case_material = wanted.value::public.case_material
      )
    then
      return false;
    end if;
  end if;

  if spec ? 'windings' and spec -> 'windings' is not null and jsonb_typeof(spec -> 'windings') <> 'null' then
    if jsonb_typeof(spec -> 'windings') <> 'array' then
      raise exception 'filter windings must be a list' using errcode = '22023';
    end if;
    if jsonb_array_length(spec -> 'windings') > 0
      and not exists (
        select 1
        from jsonb_array_elements_text(spec -> 'windings') as wanted(value)
        where p_listing.winding = wanted.value::public.winding
      )
    then
      return false;
    end if;
  end if;

  if spec ? 'complications' and spec -> 'complications' is not null and jsonb_typeof(spec -> 'complications') <> 'null' then
    if jsonb_typeof(spec -> 'complications') <> 'array' then
      raise exception 'filter complications must be a list' using errcode = '22023';
    end if;
    if jsonb_array_length(spec -> 'complications') > 0
      and not (
        p_listing.complications @> (
          select array_agg(wanted.value::public.complication)
          from jsonb_array_elements_text(spec -> 'complications') as wanted(value)
        )
      )
    then
      return false;
    end if;
  end if;

  if spec ? 'prices' and spec -> 'prices' is not null and jsonb_typeof(spec -> 'prices') <> 'null' then
    if jsonb_typeof(spec -> 'prices') <> 'array' then
      raise exception 'filter prices must be a list' using errcode = '22023';
    end if;
    if jsonb_array_length(spec -> 'prices') > 0 then
      if p_listing.price_cents is null then
        return false;
      end if;
      price_hit := false;
      for band in
        select prices.value
        from jsonb_array_elements(spec -> 'prices') as prices(value)
      loop
        if jsonb_typeof(band) <> 'object' then
          raise exception 'filter price band must be an object' using errcode = '22023';
        end if;
        if band ? 'min' and jsonb_typeof(band -> 'min') not in ('number', 'null') then
          raise exception 'filter price min must be a number' using errcode = '22023';
        end if;
        if band ? 'max' and jsonb_typeof(band -> 'max') not in ('number', 'null') then
          raise exception 'filter price max must be a number' using errcode = '22023';
        end if;
        if (band ->> 'min' is null or p_listing.price_cents >= (band ->> 'min')::numeric)
          and (band ->> 'max' is null or p_listing.price_cents <= (band ->> 'max')::numeric)
        then
          price_hit := true;
        end if;
      end loop;
      if not price_hit then
        return false;
      end if;
    end if;
  end if;

  if spec ? 'sizes' and spec -> 'sizes' is not null and jsonb_typeof(spec -> 'sizes') <> 'null' then
    if jsonb_typeof(spec -> 'sizes') <> 'array' then
      raise exception 'filter sizes must be a list' using errcode = '22023';
    end if;
    if jsonb_array_length(spec -> 'sizes') > 0 then
      select exists (
        select 1
        from jsonb_array_elements_text(spec -> 'sizes') as wanted(id)
        where wanted.id in ('small', 'mid', 'large', 'xlarge')
      ) into known;
      if known then
        select exists (
          select 1
          from jsonb_array_elements_text(spec -> 'sizes') as wanted(id)
          join (
            values
              ('small'::text, 33::numeric, 34::numeric),
              ('mid', 34, 36),
              ('large', 36, 39),
              ('xlarge', 39, null)
          ) as preset(id, lo, hi) on preset.id = wanted.id
          where p_listing.case_size_mm is not null
            and (preset.lo is null or p_listing.case_size_mm >= preset.lo)
            and (preset.hi is null or p_listing.case_size_mm <= preset.hi)
        ) into preset_hit;
        if not preset_hit then
          return false;
        end if;
      end if;
    end if;
  end if;

  if spec ? 'eras' and spec -> 'eras' is not null and jsonb_typeof(spec -> 'eras') <> 'null' then
    if jsonb_typeof(spec -> 'eras') <> 'array' then
      raise exception 'filter eras must be a list' using errcode = '22023';
    end if;
    if jsonb_array_length(spec -> 'eras') > 0 then
      select exists (
        select 1
        from jsonb_array_elements_text(spec -> 'eras') as wanted(id)
        where wanted.id in ('prewar', 'fifties', 'sixties', 'seventies', 'modern')
      ) into known;
      if known then
        select exists (
          select 1
          from jsonb_array_elements_text(spec -> 'eras') as wanted(id)
          join (
            values
              ('prewar'::text, null::numeric, 1949::numeric),
              ('fifties', 1950, 1959),
              ('sixties', 1960, 1969),
              ('seventies', 1970, 1979),
              ('modern', 1980, null)
          ) as preset(id, lo, hi) on preset.id = wanted.id
          where p_listing.year is not null
            and (preset.lo is null or p_listing.year >= preset.lo)
            and (preset.hi is null or p_listing.year <= preset.hi)
        ) into preset_hit;
        if not preset_hit then
          return false;
        end if;
      end if;
    end if;
  end if;

  if spec ? 'query' and jsonb_typeof(spec -> 'query') not in ('string', 'null') then
    raise exception 'filter query must be text' using errcode = '22023';
  end if;
  query := nullif(btrim(coalesce(spec ->> 'query', '')), '');
  if query is not null
    and not coalesce(
      (
        to_tsvector(
          'english',
          coalesce(p_listing.brand, '') || ' ' || coalesce(p_listing.model, '') || ' ' || coalesce(p_listing.reference, '')
        ) @@ websearch_to_tsquery('english', query)
        or p_listing.brand ilike '%' || query || '%'
        or p_listing.model ilike '%' || query || '%'
        or p_listing.reference ilike '%' || query || '%'
      ),
      false
    )
  then
    return false;
  end if;

  return true;
end;
$$;
