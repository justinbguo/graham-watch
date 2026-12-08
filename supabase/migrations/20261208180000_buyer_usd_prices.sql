create table if not exists public.fx_rates (
  currency text primary key,
  usd_per_unit numeric not null,
  fetched_on date not null,
  constraint fx_rates_currency_code check (currency ~ '^[A-Z]{3}$'),
  constraint fx_rates_positive check (usd_per_unit > 0)
);

alter table public.fx_rates enable row level security;

revoke all on table public.fx_rates from public, anon, authenticated;
grant select, insert, update on table public.fx_rates to service_role;

alter table public.listings
  add column if not exists price_usd_cents bigint;

create or replace function public.usd_cents(p_price_cents bigint, p_currency text)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_price_cents is null then null
    when p_currency is null or p_currency = 'USD' then p_price_cents
    else (
      select round(p_price_cents * r.usd_per_unit)::bigint
      from public.fx_rates r
      where r.currency = p_currency
    )
  end;
$$;

revoke all on function public.usd_cents(bigint, text) from public, anon, authenticated;
grant execute on function public.usd_cents(bigint, text) to service_role;

create or replace function public.listings_price_usd()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.price_usd_cents := public.usd_cents(new.price_cents, new.currency);
  return new;
end;
$$;

revoke all on function public.listings_price_usd() from public, anon, authenticated, service_role;

drop trigger if exists listings_price_usd on public.listings;
create trigger listings_price_usd
before insert or update on public.listings
for each row execute function public.listings_price_usd();

update public.listings
set price_cents = price_cents
where (currency is null or currency = 'USD')
  and price_usd_cents is distinct from price_cents;

create or replace function public.refresh_listing_usd_prices()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  updated integer;
begin
  update public.listings
  set price_usd_cents = public.usd_cents(price_cents, currency)
  where currency is not null and currency <> 'USD';
  get diagnostics updated = row_count;
  return updated;
end;
$$;

revoke all on function public.refresh_listing_usd_prices() from public, anon, authenticated;
grant execute on function public.refresh_listing_usd_prices() to service_role;

create or replace function listing_filter.sort_key(
  p_listing public.listings,
  p_fav_rank integer,
  p_sort text
)
returns bytea
language plpgsql
immutable
security invoker
set search_path = ''
as $$
declare
  payload bytea;
  flag integer;
  micros bigint;
  result bytea;
  amount bigint;
begin
  if p_sort not in ('newest', 'price_asc', 'price_desc', 'oldest', 'newest_watch') then
    raise exception 'unknown listing sort' using errcode = '22023';
  end if;
  if p_fav_rank is null or p_fav_rank < 0 or p_fav_rank > 255 then
    raise exception 'bad favorite rank' using errcode = '22023';
  end if;

  if p_sort = 'newest' then
    flag := 0;
    payload := int8send(0);
  elsif p_sort in ('price_asc', 'price_desc') then
    amount := case
      when p_listing.price_cents is null then null
      when p_listing.currency is null or p_listing.currency = 'USD' then p_listing.price_cents
      else p_listing.price_usd_cents
    end;
    if amount is null then
      flag := 1;
      payload := int8send(0);
    else
      flag := 0;
      payload := set_byte(
        int8send(amount),
        0,
        get_byte(int8send(amount), 0) # 128
      );
      if p_sort = 'price_desc' then
        payload := listing_filter.invert_bytes(payload);
      end if;
    end if;
  elsif p_listing.year is null then
    flag := 1;
    payload := int8send(0);
  else
    flag := 0;
    payload := set_byte(
      int8send(p_listing.year::bigint),
      0,
      get_byte(int8send(p_listing.year::bigint), 0) # 128
    );
    if p_sort = 'newest_watch' then
      payload := listing_filter.invert_bytes(payload);
    end if;
  end if;

  micros :=
    extract(epoch from date_trunc('second', p_listing.created_at))::bigint * 1000000
    + (
      extract(microseconds from p_listing.created_at)
      - floor(extract(seconds from p_listing.created_at)) * 1000000
    )::bigint;

  result :=
    set_byte('\x00'::bytea, 0, p_fav_rank)
    || set_byte('\x00'::bytea, 0, flag)
    || payload
    || listing_filter.invert_bytes(
      set_byte(int8send(micros), 0, get_byte(int8send(micros), 0) # 128)
    )
    || listing_filter.invert_bytes(uuid_send(p_listing.id));

  if octet_length(result) <> 34 then
    raise exception 'listing sort key was not 34 bytes' using errcode = 'XX000';
  end if;
  return result;
end;
$$;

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
  usd bigint;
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
      usd := case
        when p_listing.price_cents is null then null
        when p_listing.currency is null or p_listing.currency = 'USD' then p_listing.price_cents
        else p_listing.price_usd_cents
      end;
      if usd is null then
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
        if (band ->> 'min' is null or usd >= (band ->> 'min')::numeric)
          and (band ->> 'max' is null or usd <= (band ->> 'max')::numeric)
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

create or replace function public.buyer_taste()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with caller as (
    select auth.uid() as uid
  ),
  stacks as (
    select
      e.listing_id,
      public.net_taste_actions(array_agg(e.kind::text order by e.occurred_at, e.id)) as actions
    from public.buyer_events e
    cross join caller
    where caller.uid is not null
      and e.user_id = caller.uid
      and e.kind in ('save', 'pass', 'dealer_click', 'undo', 'unsave')
      and e.listing_id is not null
    group by e.listing_id
  ),
  scored as (
    select
      l.brand_key as brand,
      l.style::text as sty,
      case
        when l.price_cents is null then null
        when l.currency is null or l.currency = 'USD' then
          case
            when l.price_cents < 500000 then 'low'
            when l.price_cents < 1500000 then 'mid'
            else 'high'
          end
        when l.price_usd_cents is null then null
        when l.price_usd_cents < 500000 then 'low'
        when l.price_usd_cents < 1500000 then 'mid'
        else 'high'
      end as band,
      case a.action
        when 'dealer_click' then 300
        when 'save' then 200
        when 'pass' then -100
        else 0
      end as w,
      case a.action
        when 'dealer_click' then 100
        when 'save' then 60
        when 'pass' then -30
        else 0
      end as facet
    from stacks s
    join public.listings l on l.id = s.listing_id
    cross join lateral unnest(s.actions) as a(action)
  )
  select jsonb_build_object(
    'brand', coalesce((
      select jsonb_object_agg(brand, total)
      from (
        select brand, sum(w)::integer as total
        from scored
        where brand is not null and brand <> '' and w <> 0
        group by brand
      ) totals
    ), '{}'::jsonb),
    'style', coalesce((
      select jsonb_object_agg(sty, total)
      from (
        select sty, sum(facet)::integer as total
        from scored
        where sty is not null and sty <> '' and facet <> 0
        group by sty
      ) totals
    ), '{}'::jsonb),
    'band', coalesce((
      select jsonb_object_agg(band, total)
      from (
        select band, sum(facet)::integer as total
        from scored
        where band is not null and facet <> 0
        group by band
      ) totals
    ), '{}'::jsonb)
  );
$$;

create or replace function public.rank_buy_feed(
  p_spec jsonb default '{}'::jsonb,
  p_limit integer default 20,
  p_cursor text default null,
  p_seed jsonb default '{}'::jsonb
)
returns table (listing public.listings, cursor text, cover_storage_path text, cover_source_url text)
language sql
stable
security definer
set search_path = ''
as $$
  with args as (
    select
      coalesce(p_spec, '{}'::jsonb) as spec,
      least(greatest(coalesce(p_limit, 20), 1), 50) as lim
  ),
  weights as materialized (
    select
      public.rank_weights(coalesce(p_seed, '{}'::jsonb)) as w,
      public.rank_taste_hash(coalesce(p_seed, '{}'::jsonb)) as taste
  ),
  caller as materialized (
    select (select auth.uid()) as uid
  ),
  followed as materialized (
    select f.dealer_id
    from public.dealer_follows f
    join caller on f.user_id = caller.uid
  ),
  unpacked as (
    select * from public.rank_open_cursor(p_cursor, coalesce(p_seed, '{}'::jsonb))
  ),
  matched as materialized (
    select
      l as listing,
      l.photo_count as photos,
      (fl.dealer_id is not null) as followed
    from public.listings l
    join public.dealers d on d.id = l.dealer_id
    left join followed fl on fl.dealer_id = l.dealer_id
    cross join args
    cross join caller
    where l.status = 'active'
      and l.sold_at is null
      and d.permission = 'approved'
      and public.discovery_visible_to_caller(true, l.imported_by, d.claimed_by)
      and not exists (
        select 1
        from public.swipes s
        where s.listing_id = l.id
          and s.actor_id = caller.uid
      )
      and public.listing_matches(l, args.spec)
      and public.listing_for_buyer(l)
      and (
        l.photo_count >= 3
        or (
          caller.uid is not null
          and (
            l.imported_by = caller.uid
            or d.claimed_by = caller.uid
            or d.created_by = caller.uid
          )
        )
      )
  ),
  scored as materialized (
    select
      matched.listing,
      (matched.listing).id as id,
      (matched.listing).dealer_id as dealer_id,
      (matched.listing).brand_key as brand_key,
      (matched.listing).created_at as created_at,
      (
        coalesce((weights.w #>> array['brand', coalesce((matched.listing).brand_key, '')])::integer, 0)
        + case
            when (matched.listing).style is null then 0
            else coalesce((weights.w #>> array['style', (matched.listing).style::text])::integer, 0)
          end
        + case
            when (matched.listing).price_cents is null then 0
            when (matched.listing).currency is null or (matched.listing).currency = 'USD' then
              case
                when (matched.listing).price_cents < 500000
                  then coalesce((weights.w #>> array['band', 'low'])::integer, 0)
                when (matched.listing).price_cents < 1500000
                  then coalesce((weights.w #>> array['band', 'mid'])::integer, 0)
                else coalesce((weights.w #>> array['band', 'high'])::integer, 0)
              end
            when (matched.listing).price_usd_cents is null then 0
            when (matched.listing).price_usd_cents < 500000
              then coalesce((weights.w #>> array['band', 'low'])::integer, 0)
            when (matched.listing).price_usd_cents < 1500000
              then coalesce((weights.w #>> array['band', 'mid'])::integer, 0)
            else coalesce((weights.w #>> array['band', 'high'])::integer, 0)
          end
        + case when matched.followed then 500 else 0 end
        + case when (matched.listing).price_cents is not null then 50 else 0 end
        + least(matched.photos, 3) * 10
        + case
            when (matched.listing).created_at > now() - interval '7 days' then 120
            when (matched.listing).created_at > now() - interval '30 days' then 60
            when (matched.listing).created_at > now() - interval '90 days' then 20
            else 0
          end
      ) as score
    from matched
    cross join weights
  ),
  mixed as (
    select m.id, m.slot
    from public.shop_mix((
      select jsonb_agg(jsonb_build_object(
        'id', scored.id,
        'dealer_id', scored.dealer_id,
        'brand_key', scored.brand_key,
        'score', scored.score,
        'created_at', scored.created_at
      ))
      from scored
    )) m
  ),
  slotted as (
    select scored.listing, scored.id, scored.created_at, scored.score, mixed.slot
    from scored
    join mixed on mixed.id = scored.id
  ),
  ordered as (
    select slotted.listing, slotted.score, slotted.slot, slotted.created_at, slotted.id
    from slotted
    left join unpacked on true
    where unpacked.id is null
      or slotted.slot > unpacked.slot
      or (slotted.slot = unpacked.slot and slotted.score < unpacked.score)
      or (
        slotted.slot = unpacked.slot
        and slotted.score = unpacked.score
        and slotted.created_at < unpacked.created_at
      )
      or (
        slotted.slot = unpacked.slot
        and slotted.score = unpacked.score
        and slotted.created_at = unpacked.created_at
        and slotted.id > unpacked.id
      )
    order by slotted.slot, slotted.score desc, slotted.created_at desc, slotted.id
    limit (select lim + 1 from args)
  )
  select
    ordered.listing,
    case
      when (select count(*) from ordered) > (select lim from args) then public.rank_pack_cursor(
        (select o.slot from ordered o order by o.slot, o.score desc, o.created_at desc, o.id offset ((select lim from args) - 1) limit 1),
        (select o.score from ordered o order by o.slot, o.score desc, o.created_at desc, o.id offset ((select lim from args) - 1) limit 1),
        (select o.created_at from ordered o order by o.slot, o.score desc, o.created_at desc, o.id offset ((select lim from args) - 1) limit 1),
        (select o.id from ordered o order by o.slot, o.score desc, o.created_at desc, o.id offset ((select lim from args) - 1) limit 1),
        (select w.taste from weights w)
      )
      else null
    end,
    cover.storage_path,
    cover.source_url
  from ordered
  left join lateral (
    select p.storage_path, p.source_url
    from public.listing_photos p
    where p.listing_id = (ordered.listing).id
    order by p.position, p.id
    limit 1
  ) cover on true
  order by ordered.slot, ordered.score desc, ordered.created_at desc, ordered.id
  limit (select lim from args);
$$;
