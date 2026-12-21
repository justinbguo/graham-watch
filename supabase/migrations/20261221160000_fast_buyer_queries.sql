create or replace function public.listing_gallery_ready(p_listing_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.listings l
    where l.id = p_listing_id
      and l.photo_count >= 1
  );
$$;

create or replace function public.listing_on_deck(p_listing public.listings)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select p_listing.status = 'active'
    and p_listing.sold_at is null
    and p_listing.photo_count >= 1
    and public.listing_for_buyer(p_listing);
$$;

drop policy if exists "approved catalogue is readable before sign-in" on public.listings;
create policy "approved catalogue is readable before sign-in"
on public.listings
for select
to anon
using (
  status = 'active'
  and sold_at is null
  and photo_count >= 1
);

drop policy if exists "anon buyers skip rolex and post-1985" on public.listings;
create policy "anon buyers skip rolex and post-1985"
on public.listings
as restrictive
for select
to anon
using (
  not (
    coalesce(brand_key, '') like 'rolex%'
    or lower(btrim(brand)) ~ '^rolex([^a-z]|$)'
  )
  and (year is null or year <= 1985)
  and (case_size_mm is null or case_size_mm >= 33)
  and exists (
    select 1
    from public.dealers d
    where d.id = dealer_id
      and d.permission = 'approved'
  )
);

drop policy if exists "approved or owned listings are readable" on public.listings;
create policy "approved or owned listings are readable"
on public.listings
for select
to authenticated
using (
  imported_by = (select auth.uid())
  or exists (
    select 1
    from public.dealers d
    where d.id = listings.dealer_id
      and (
        d.claimed_by = (select auth.uid())
        or d.created_by = (select auth.uid())
        or (
          listings.status = 'active'
          and d.permission = 'approved'
          and listings.photo_count >= 1
        )
      )
  )
);

drop policy if exists "signed-in buyers skip rolex and post-1985" on public.listings;
create policy "signed-in buyers skip rolex and post-1985"
on public.listings
as restrictive
for select
to authenticated
using (
  (
    not (
      coalesce(brand_key, '') like 'rolex%'
      or lower(btrim(brand)) ~ '^rolex([^a-z]|$)'
    )
    and (year is null or year <= 1985)
    and (case_size_mm is null or case_size_mm >= 33)
    and exists (
      select 1
      from public.dealers d
      where d.id = dealer_id
        and d.permission = 'approved'
    )
  )
  or imported_by = (select auth.uid())
  or public.is_operator()
  or public.controls_dealer(dealer_id)
);

drop policy if exists "photos of the public catalogue are readable before sign-in" on public.listing_photos;
create policy "photos of the public catalogue are readable before sign-in"
on public.listing_photos
for select
to anon
using (
  exists (
    select 1
    from public.listings l
    join public.dealers d on d.id = l.dealer_id
    where l.id = listing_id
      and l.status = 'active'
      and l.sold_at is null
      and d.permission = 'approved'
  )
);

create index if not exists listings_buyer_feed_active_idx
  on public.listings (pacific_day desc, dealer_id, created_at desc, id desc)
  where status = 'active' and sold_at is null and photo_count >= 1 and on_new;

create index if not exists listings_buyer_browse_active_idx
  on public.listings (browse_score desc, created_at desc, id desc)
  where status = 'active' and sold_at is null and photo_count >= 1;

create index if not exists listings_buyer_brand_feed_idx
  on public.listings (brand_key, pacific_day desc, dealer_id, created_at desc, id desc)
  where status = 'active' and sold_at is null and photo_count >= 1 and on_new;

create index if not exists listings_buyer_dealer_feed_idx
  on public.listings (dealer_id, pacific_day desc, created_at desc, id desc)
  where status = 'active' and sold_at is null and photo_count >= 1 and on_new;

create index if not exists listings_buyer_brand_browse_idx
  on public.listings (brand_key, browse_score desc, created_at desc, id desc)
  where status = 'active' and sold_at is null and photo_count >= 1;

create index if not exists listings_buyer_dealer_browse_idx
  on public.listings (dealer_id, browse_score desc, created_at desc, id desc)
  where status = 'active' and sold_at is null and photo_count >= 1;

create index if not exists listing_photos_cover_idx
  on public.listing_photos (listing_id, position)
  include (source_url, storage_path, card_path);

create or replace function listing_filter.parse_spec(p_spec jsonb)
returns table (
  is_empty boolean,
  has_brands boolean,
  brands text[],
  has_dealers boolean,
  dealer_ids uuid[],
  has_styles boolean,
  styles public.watch_style[],
  has_materials boolean,
  materials public.case_material[],
  has_windings boolean,
  windings public.winding[],
  has_complications boolean,
  complications public.complication[],
  has_prices boolean,
  price_ranges numrange[],
  has_sizes boolean,
  size_ranges numrange[],
  has_eras boolean,
  era_ranges int4range[],
  query_text text,
  query_like text,
  query_ts tsquery
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_has_brands boolean := false;
  v_brands text[] := '{}';
  v_has_dealers boolean := false;
  v_dealer_ids uuid[] := '{}';
  v_has_styles boolean := false;
  v_styles public.watch_style[] := '{}';
  v_has_materials boolean := false;
  v_materials public.case_material[] := '{}';
  v_has_windings boolean := false;
  v_windings public.winding[] := '{}';
  v_has_complications boolean := false;
  v_complications public.complication[] := '{}';
  v_has_prices boolean := false;
  v_price_ranges numrange[] := '{}';
  v_has_sizes boolean := false;
  v_size_ranges numrange[] := '{}';
  v_has_eras boolean := false;
  v_era_ranges int4range[] := '{}';
  v_query_text text := null;
  v_query_like text := null;
  v_query_ts tsquery := null;
  v_band jsonb;
  v_lo numeric;
  v_hi numeric;
begin
  if p_spec is null then
    return query select
      true,
      v_has_brands, v_brands,
      v_has_dealers, v_dealer_ids,
      v_has_styles, v_styles,
      v_has_materials, v_materials,
      v_has_windings, v_windings,
      v_has_complications, v_complications,
      v_has_prices, v_price_ranges,
      v_has_sizes, v_size_ranges,
      v_has_eras, v_era_ranges,
      v_query_text, v_query_like, v_query_ts;
    return;
  end if;

  if jsonb_typeof(p_spec) <> 'object' then
    raise exception 'filter spec must be an object' using errcode = '22023';
  end if;

  if p_spec ? 'brands' and p_spec -> 'brands' is not null and jsonb_typeof(p_spec -> 'brands') <> 'null' then
    if jsonb_typeof(p_spec -> 'brands') <> 'array' then
      raise exception 'filter brands must be a list' using errcode = '22023';
    end if;
    if jsonb_array_length(p_spec -> 'brands') > 0 then
      v_has_brands := true;
      select coalesce(array_agg(wanted.value), '{}')
      into v_brands
      from jsonb_array_elements_text(p_spec -> 'brands') as wanted(value);
    end if;
  end if;

  if p_spec ? 'dealers' and p_spec -> 'dealers' is not null and jsonb_typeof(p_spec -> 'dealers') <> 'null' then
    if jsonb_typeof(p_spec -> 'dealers') <> 'array' then
      raise exception 'filter dealers must be a list' using errcode = '22023';
    end if;
    if jsonb_array_length(p_spec -> 'dealers') > 0 then
      v_has_dealers := true;
      select coalesce(array_agg(wanted.value::uuid), '{}')
      into v_dealer_ids
      from jsonb_array_elements_text(p_spec -> 'dealers') as wanted(value)
      where wanted.value ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
    end if;
  end if;

  if p_spec ? 'styles' and p_spec -> 'styles' is not null and jsonb_typeof(p_spec -> 'styles') <> 'null' then
    if jsonb_typeof(p_spec -> 'styles') <> 'array' then
      raise exception 'filter styles must be a list' using errcode = '22023';
    end if;
    if jsonb_array_length(p_spec -> 'styles') > 0 then
      v_has_styles := true;
      select coalesce(array_agg(wanted.value::public.watch_style), '{}')
      into v_styles
      from jsonb_array_elements_text(p_spec -> 'styles') as wanted(value);
    end if;
  end if;

  if p_spec ? 'materials' and p_spec -> 'materials' is not null and jsonb_typeof(p_spec -> 'materials') <> 'null' then
    if jsonb_typeof(p_spec -> 'materials') <> 'array' then
      raise exception 'filter materials must be a list' using errcode = '22023';
    end if;
    if jsonb_array_length(p_spec -> 'materials') > 0 then
      v_has_materials := true;
      select coalesce(array_agg(wanted.value::public.case_material), '{}')
      into v_materials
      from jsonb_array_elements_text(p_spec -> 'materials') as wanted(value);
    end if;
  end if;

  if p_spec ? 'windings' and p_spec -> 'windings' is not null and jsonb_typeof(p_spec -> 'windings') <> 'null' then
    if jsonb_typeof(p_spec -> 'windings') <> 'array' then
      raise exception 'filter windings must be a list' using errcode = '22023';
    end if;
    if jsonb_array_length(p_spec -> 'windings') > 0 then
      v_has_windings := true;
      select coalesce(array_agg(wanted.value::public.winding), '{}')
      into v_windings
      from jsonb_array_elements_text(p_spec -> 'windings') as wanted(value);
    end if;
  end if;

  if p_spec ? 'complications' and p_spec -> 'complications' is not null and jsonb_typeof(p_spec -> 'complications') <> 'null' then
    if jsonb_typeof(p_spec -> 'complications') <> 'array' then
      raise exception 'filter complications must be a list' using errcode = '22023';
    end if;
    if jsonb_array_length(p_spec -> 'complications') > 0 then
      v_has_complications := true;
      select coalesce(array_agg(wanted.value::public.complication), '{}')
      into v_complications
      from jsonb_array_elements_text(p_spec -> 'complications') as wanted(value);
    end if;
  end if;

  if p_spec ? 'prices' and p_spec -> 'prices' is not null and jsonb_typeof(p_spec -> 'prices') <> 'null' then
    if jsonb_typeof(p_spec -> 'prices') <> 'array' then
      raise exception 'filter prices must be a list' using errcode = '22023';
    end if;
    if jsonb_array_length(p_spec -> 'prices') > 0 then
      v_has_prices := true;
      for v_band in
        select prices.value
        from jsonb_array_elements(p_spec -> 'prices') as prices(value)
      loop
        if jsonb_typeof(v_band) <> 'object' then
          raise exception 'filter price band must be an object' using errcode = '22023';
        end if;
        if v_band ? 'min' and jsonb_typeof(v_band -> 'min') not in ('number', 'null') then
          raise exception 'filter price min must be a number' using errcode = '22023';
        end if;
        if v_band ? 'max' and jsonb_typeof(v_band -> 'max') not in ('number', 'null') then
          raise exception 'filter price max must be a number' using errcode = '22023';
        end if;
        v_lo := case when v_band ->> 'min' is null then null else (v_band ->> 'min')::numeric end;
        v_hi := case when v_band ->> 'max' is null then null else (v_band ->> 'max')::numeric end;
        if v_lo is null or v_hi is null or v_lo <= v_hi then
          v_price_ranges := array_append(v_price_ranges, numrange(v_lo, v_hi, '[]'));
        end if;
      end loop;
    end if;
  end if;

  if p_spec ? 'sizes' and p_spec -> 'sizes' is not null and jsonb_typeof(p_spec -> 'sizes') <> 'null' then
    if jsonb_typeof(p_spec -> 'sizes') <> 'array' then
      raise exception 'filter sizes must be a list' using errcode = '22023';
    end if;
    if jsonb_array_length(p_spec -> 'sizes') > 0 then
      select coalesce(array_agg(preset.r), '{}')
      into v_size_ranges
      from jsonb_array_elements_text(p_spec -> 'sizes') as wanted(id)
      join (
        values
          ('small'::text, numrange(33, 34, '[]')),
          ('mid', numrange(34, 36, '[]')),
          ('large', numrange(36, 39, '[]')),
          ('xlarge', numrange(39, null, '[]'))
      ) as preset(id, r) on preset.id = wanted.id;
      v_has_sizes := cardinality(v_size_ranges) > 0;
    end if;
  end if;

  if p_spec ? 'eras' and p_spec -> 'eras' is not null and jsonb_typeof(p_spec -> 'eras') <> 'null' then
    if jsonb_typeof(p_spec -> 'eras') <> 'array' then
      raise exception 'filter eras must be a list' using errcode = '22023';
    end if;
    if jsonb_array_length(p_spec -> 'eras') > 0 then
      select coalesce(array_agg(preset.r), '{}')
      into v_era_ranges
      from jsonb_array_elements_text(p_spec -> 'eras') as wanted(id)
      join (
        values
          ('prewar'::text, int4range(null, 1949, '[]')),
          ('fifties', int4range(1950, 1959, '[]')),
          ('sixties', int4range(1960, 1969, '[]')),
          ('seventies', int4range(1970, 1979, '[]')),
          ('modern', int4range(1980, null, '[]'))
      ) as preset(id, r) on preset.id = wanted.id;
      v_has_eras := cardinality(v_era_ranges) > 0;
    end if;
  end if;

  if p_spec ? 'query' and jsonb_typeof(p_spec -> 'query') not in ('string', 'null') then
    raise exception 'filter query must be text' using errcode = '22023';
  end if;
  v_query_text := nullif(btrim(coalesce(p_spec ->> 'query', '')), '');
  if v_query_text is not null then
    v_query_like := '%' || v_query_text || '%';
    v_query_ts := websearch_to_tsquery('english', v_query_text);
  end if;

  return query select
    not (
      v_has_brands
      or v_has_dealers
      or v_has_styles
      or v_has_materials
      or v_has_windings
      or v_has_complications
      or v_has_prices
      or v_has_sizes
      or v_has_eras
      or v_query_text is not null
    ),
    v_has_brands, v_brands,
    v_has_dealers, v_dealer_ids,
    v_has_styles, v_styles,
    v_has_materials, v_materials,
    v_has_windings, v_windings,
    v_has_complications, v_complications,
    v_has_prices, v_price_ranges,
    v_has_sizes, v_size_ranges,
    v_has_eras, v_era_ranges,
    v_query_text, v_query_like, v_query_ts;
end;
$$;

revoke all on function listing_filter.parse_spec(jsonb) from public;
grant execute on function listing_filter.parse_spec(jsonb) to anon, authenticated, service_role;

create or replace function public.buyer_feed(
  p_after_day date default 'infinity',
  p_after_dealer uuid default null,
  p_after_at timestamptz default null,
  p_after_id uuid default null,
  p_limit integer default 48,
  p_spec jsonb default null
)
returns table (
  id uuid,
  dealer_id uuid,
  dealer_name text,
  dealer_logo_url text,
  brand text,
  model text,
  reference text,
  year integer,
  price_cents bigint,
  price_usd_cents bigint,
  currency text,
  source_url text,
  created_at timestamptz,
  day date,
  photo_url text,
  photo_path text,
  card_path text
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  s record;
  v_limit integer := least(greatest(coalesce(p_limit, 48), 1), 200);
begin
  select * into s from listing_filter.parse_spec(p_spec);

  if s.is_empty then
    return query
    with page as materialized (
      select
        l.id,
        l.dealer_id,
        l.brand,
        l.model,
        l.reference,
        l.year,
        l.price_cents,
        l.price_usd_cents,
        l.currency,
        l.source_url,
        l.created_at,
        l.pacific_day
      from public.listings l
      where l.on_new
        and l.pacific_day <= p_after_day
        and (
          l.pacific_day < p_after_day
          or l.dealer_id > p_after_dealer
          or (
            l.dealer_id = p_after_dealer
            and (l.created_at < p_after_at or (l.created_at = p_after_at and l.id < p_after_id))
          )
        )
      order by l.pacific_day desc, l.dealer_id, l.created_at desc, l.id desc
      limit v_limit
    )
    select
      page.id,
      page.dealer_id,
      d.name,
      d.logo_url,
      page.brand,
      page.model,
      page.reference,
      page.year,
      page.price_cents,
      page.price_usd_cents,
      page.currency,
      page.source_url,
      page.created_at,
      page.pacific_day,
      p.source_url,
      p.storage_path,
      p.card_path
    from page
    left join public.dealers d on d.id = page.dealer_id
    left join lateral (
      select ph.source_url, ph.storage_path, ph.card_path
      from public.listing_photos ph
      where ph.listing_id = page.id
      order by ph.position
      limit 1
    ) p on true
    order by page.pacific_day desc, page.dealer_id, page.created_at desc, page.id desc;
    return;
  end if;

  if s.has_dealers then
    return query
    with page as materialized (
      select
        l.id,
        l.dealer_id,
        l.brand,
        l.model,
        l.reference,
        l.year,
        l.price_cents,
        l.price_usd_cents,
        l.currency,
        l.source_url,
        l.created_at,
        l.pacific_day
      from public.listings l
      where l.on_new
        and l.dealer_id = any (s.dealer_ids)
        and l.pacific_day <= p_after_day
        and (
          l.pacific_day < p_after_day
          or l.dealer_id > p_after_dealer
          or (
            l.dealer_id = p_after_dealer
            and (l.created_at < p_after_at or (l.created_at = p_after_at and l.id < p_after_id))
          )
        )
        and (not s.has_brands or l.brand_key = any (s.brands))
        and (not s.has_styles or l.style = any (s.styles))
        and (not s.has_materials or l.case_material = any (s.materials))
        and (not s.has_windings or l.winding = any (s.windings))
        and (not s.has_complications or coalesce(l.complications @> s.complications, false))
        and (
          not s.has_prices
          or coalesce(
            (
              case
                when l.price_cents is null then null
                when l.currency is null or l.currency = 'USD' then l.price_cents
                else l.price_usd_cents
              end
            )::numeric <@ any (s.price_ranges),
            false
          )
        )
        and (not s.has_sizes or coalesce(l.case_size_mm <@ any (s.size_ranges), false))
        and (not s.has_eras or coalesce(l.year <@ any (s.era_ranges), false))
        and (
          s.query_text is null
          or coalesce(
            to_tsvector(
              'english',
              coalesce(l.brand, '') || ' ' || coalesce(l.model, '') || ' ' || coalesce(l.reference, '')
            ) @@ s.query_ts
            or l.brand ilike s.query_like
            or l.model ilike s.query_like
            or l.reference ilike s.query_like,
            false
          )
        )
      order by l.pacific_day desc, l.dealer_id, l.created_at desc, l.id desc
      limit v_limit
    )
    select
      page.id,
      page.dealer_id,
      d.name,
      d.logo_url,
      page.brand,
      page.model,
      page.reference,
      page.year,
      page.price_cents,
      page.price_usd_cents,
      page.currency,
      page.source_url,
      page.created_at,
      page.pacific_day,
      p.source_url,
      p.storage_path,
      p.card_path
    from page
    left join public.dealers d on d.id = page.dealer_id
    left join lateral (
      select ph.source_url, ph.storage_path, ph.card_path
      from public.listing_photos ph
      where ph.listing_id = page.id
      order by ph.position
      limit 1
    ) p on true
    order by page.pacific_day desc, page.dealer_id, page.created_at desc, page.id desc;
    return;
  end if;

  if s.has_brands then
    return query
    with page as materialized (
      select
        l.id,
        l.dealer_id,
        l.brand,
        l.model,
        l.reference,
        l.year,
        l.price_cents,
        l.price_usd_cents,
        l.currency,
        l.source_url,
        l.created_at,
        l.pacific_day
      from public.listings l
      where l.on_new
        and l.brand_key = any (s.brands)
        and l.pacific_day <= p_after_day
        and (
          l.pacific_day < p_after_day
          or l.dealer_id > p_after_dealer
          or (
            l.dealer_id = p_after_dealer
            and (l.created_at < p_after_at or (l.created_at = p_after_at and l.id < p_after_id))
          )
        )
        and (not s.has_styles or l.style = any (s.styles))
        and (not s.has_materials or l.case_material = any (s.materials))
        and (not s.has_windings or l.winding = any (s.windings))
        and (not s.has_complications or coalesce(l.complications @> s.complications, false))
        and (
          not s.has_prices
          or coalesce(
            (
              case
                when l.price_cents is null then null
                when l.currency is null or l.currency = 'USD' then l.price_cents
                else l.price_usd_cents
              end
            )::numeric <@ any (s.price_ranges),
            false
          )
        )
        and (not s.has_sizes or coalesce(l.case_size_mm <@ any (s.size_ranges), false))
        and (not s.has_eras or coalesce(l.year <@ any (s.era_ranges), false))
        and (
          s.query_text is null
          or coalesce(
            to_tsvector(
              'english',
              coalesce(l.brand, '') || ' ' || coalesce(l.model, '') || ' ' || coalesce(l.reference, '')
            ) @@ s.query_ts
            or l.brand ilike s.query_like
            or l.model ilike s.query_like
            or l.reference ilike s.query_like,
            false
          )
        )
      order by l.pacific_day desc, l.dealer_id, l.created_at desc, l.id desc
      limit v_limit
    )
    select
      page.id,
      page.dealer_id,
      d.name,
      d.logo_url,
      page.brand,
      page.model,
      page.reference,
      page.year,
      page.price_cents,
      page.price_usd_cents,
      page.currency,
      page.source_url,
      page.created_at,
      page.pacific_day,
      p.source_url,
      p.storage_path,
      p.card_path
    from page
    left join public.dealers d on d.id = page.dealer_id
    left join lateral (
      select ph.source_url, ph.storage_path, ph.card_path
      from public.listing_photos ph
      where ph.listing_id = page.id
      order by ph.position
      limit 1
    ) p on true
    order by page.pacific_day desc, page.dealer_id, page.created_at desc, page.id desc;
    return;
  end if;

  return query
  with page as materialized (
    select
      l.id,
      l.dealer_id,
      l.brand,
      l.model,
      l.reference,
      l.year,
      l.price_cents,
      l.price_usd_cents,
      l.currency,
      l.source_url,
      l.created_at,
      l.pacific_day
    from public.listings l
    where l.on_new
      and l.pacific_day <= p_after_day
      and (
        l.pacific_day < p_after_day
        or l.dealer_id > p_after_dealer
        or (
          l.dealer_id = p_after_dealer
          and (l.created_at < p_after_at or (l.created_at = p_after_at and l.id < p_after_id))
        )
      )
      and (not s.has_styles or l.style = any (s.styles))
      and (not s.has_materials or l.case_material = any (s.materials))
      and (not s.has_windings or l.winding = any (s.windings))
      and (not s.has_complications or coalesce(l.complications @> s.complications, false))
      and (
        not s.has_prices
        or coalesce(
          (
            case
              when l.price_cents is null then null
              when l.currency is null or l.currency = 'USD' then l.price_cents
              else l.price_usd_cents
            end
          )::numeric <@ any (s.price_ranges),
          false
        )
      )
      and (not s.has_sizes or coalesce(l.case_size_mm <@ any (s.size_ranges), false))
      and (not s.has_eras or coalesce(l.year <@ any (s.era_ranges), false))
      and (
        s.query_text is null
        or coalesce(
          to_tsvector(
            'english',
            coalesce(l.brand, '') || ' ' || coalesce(l.model, '') || ' ' || coalesce(l.reference, '')
          ) @@ s.query_ts
          or l.brand ilike s.query_like
          or l.model ilike s.query_like
          or l.reference ilike s.query_like,
          false
        )
      )
    order by l.pacific_day desc, l.dealer_id, l.created_at desc, l.id desc
    limit v_limit
  )
  select
    page.id,
    page.dealer_id,
    d.name,
    d.logo_url,
    page.brand,
    page.model,
    page.reference,
    page.year,
    page.price_cents,
    page.price_usd_cents,
    page.currency,
    page.source_url,
    page.created_at,
    page.pacific_day,
    p.source_url,
    p.storage_path,
    p.card_path
  from page
  left join public.dealers d on d.id = page.dealer_id
  left join lateral (
    select ph.source_url, ph.storage_path, ph.card_path
    from public.listing_photos ph
    where ph.listing_id = page.id
    order by ph.position
    limit 1
  ) p on true
  order by page.pacific_day desc, page.dealer_id, page.created_at desc, page.id desc;
end;
$$;

create or replace function public.buyer_browse(
  p_after_score integer default null,
  p_after_at timestamptz default null,
  p_after_id uuid default null,
  p_limit integer default 48,
  p_spec jsonb default null
)
returns table (
  id uuid,
  dealer_id uuid,
  dealer_name text,
  dealer_logo_url text,
  brand text,
  model text,
  reference text,
  year integer,
  price_cents bigint,
  price_usd_cents bigint,
  currency text,
  source_url text,
  created_at timestamptz,
  day date,
  photo_url text,
  photo_path text,
  card_path text,
  browse_score integer
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  s record;
  v_limit integer := least(greatest(coalesce(p_limit, 48), 1), 200);
begin
  select * into s from listing_filter.parse_spec(p_spec);

  if s.is_empty then
    return query
    with page as materialized (
      select
        l.id,
        l.dealer_id,
        l.brand,
        l.model,
        l.reference,
        l.year,
        l.price_cents,
        l.price_usd_cents,
        l.currency,
        l.source_url,
        l.created_at,
        l.pacific_day,
        l.browse_score
      from public.listings l
      where (
        p_after_id is null
        or l.browse_score < p_after_score
        or (l.browse_score = p_after_score and l.created_at < p_after_at)
        or (
          l.browse_score = p_after_score
          and l.created_at = p_after_at
          and l.id < p_after_id
        )
      )
      order by l.browse_score desc, l.created_at desc, l.id desc
      limit v_limit
    )
    select
      page.id,
      page.dealer_id,
      d.name,
      d.logo_url,
      page.brand,
      page.model,
      page.reference,
      page.year,
      page.price_cents,
      page.price_usd_cents,
      page.currency,
      page.source_url,
      page.created_at,
      page.pacific_day,
      p.source_url,
      p.storage_path,
      p.card_path,
      page.browse_score
    from page
    left join public.dealers d on d.id = page.dealer_id
    left join lateral (
      select ph.source_url, ph.storage_path, ph.card_path
      from public.listing_photos ph
      where ph.listing_id = page.id
      order by ph.position
      limit 1
    ) p on true
    order by page.browse_score desc, page.created_at desc, page.id desc;
    return;
  end if;

  if s.has_dealers then
    return query
    with page as materialized (
      select
        l.id,
        l.dealer_id,
        l.brand,
        l.model,
        l.reference,
        l.year,
        l.price_cents,
        l.price_usd_cents,
        l.currency,
        l.source_url,
        l.created_at,
        l.pacific_day,
        l.browse_score
      from public.listings l
      where l.dealer_id = any (s.dealer_ids)
        and (
          p_after_id is null
          or l.browse_score < p_after_score
          or (l.browse_score = p_after_score and l.created_at < p_after_at)
          or (
            l.browse_score = p_after_score
            and l.created_at = p_after_at
            and l.id < p_after_id
          )
        )
        and (not s.has_brands or l.brand_key = any (s.brands))
        and (not s.has_styles or l.style = any (s.styles))
        and (not s.has_materials or l.case_material = any (s.materials))
        and (not s.has_windings or l.winding = any (s.windings))
        and (not s.has_complications or coalesce(l.complications @> s.complications, false))
        and (
          not s.has_prices
          or coalesce(
            (
              case
                when l.price_cents is null then null
                when l.currency is null or l.currency = 'USD' then l.price_cents
                else l.price_usd_cents
              end
            )::numeric <@ any (s.price_ranges),
            false
          )
        )
        and (not s.has_sizes or coalesce(l.case_size_mm <@ any (s.size_ranges), false))
        and (not s.has_eras or coalesce(l.year <@ any (s.era_ranges), false))
        and (
          s.query_text is null
          or coalesce(
            to_tsvector(
              'english',
              coalesce(l.brand, '') || ' ' || coalesce(l.model, '') || ' ' || coalesce(l.reference, '')
            ) @@ s.query_ts
            or l.brand ilike s.query_like
            or l.model ilike s.query_like
            or l.reference ilike s.query_like,
            false
          )
        )
      order by l.browse_score desc, l.created_at desc, l.id desc
      limit v_limit
    )
    select
      page.id,
      page.dealer_id,
      d.name,
      d.logo_url,
      page.brand,
      page.model,
      page.reference,
      page.year,
      page.price_cents,
      page.price_usd_cents,
      page.currency,
      page.source_url,
      page.created_at,
      page.pacific_day,
      p.source_url,
      p.storage_path,
      p.card_path,
      page.browse_score
    from page
    left join public.dealers d on d.id = page.dealer_id
    left join lateral (
      select ph.source_url, ph.storage_path, ph.card_path
      from public.listing_photos ph
      where ph.listing_id = page.id
      order by ph.position
      limit 1
    ) p on true
    order by page.browse_score desc, page.created_at desc, page.id desc;
    return;
  end if;

  if s.has_brands then
    return query
    with page as materialized (
      select
        l.id,
        l.dealer_id,
        l.brand,
        l.model,
        l.reference,
        l.year,
        l.price_cents,
        l.price_usd_cents,
        l.currency,
        l.source_url,
        l.created_at,
        l.pacific_day,
        l.browse_score
      from public.listings l
      where l.brand_key = any (s.brands)
        and (
          p_after_id is null
          or l.browse_score < p_after_score
          or (l.browse_score = p_after_score and l.created_at < p_after_at)
          or (
            l.browse_score = p_after_score
            and l.created_at = p_after_at
            and l.id < p_after_id
          )
        )
        and (not s.has_styles or l.style = any (s.styles))
        and (not s.has_materials or l.case_material = any (s.materials))
        and (not s.has_windings or l.winding = any (s.windings))
        and (not s.has_complications or coalesce(l.complications @> s.complications, false))
        and (
          not s.has_prices
          or coalesce(
            (
              case
                when l.price_cents is null then null
                when l.currency is null or l.currency = 'USD' then l.price_cents
                else l.price_usd_cents
              end
            )::numeric <@ any (s.price_ranges),
            false
          )
        )
        and (not s.has_sizes or coalesce(l.case_size_mm <@ any (s.size_ranges), false))
        and (not s.has_eras or coalesce(l.year <@ any (s.era_ranges), false))
        and (
          s.query_text is null
          or coalesce(
            to_tsvector(
              'english',
              coalesce(l.brand, '') || ' ' || coalesce(l.model, '') || ' ' || coalesce(l.reference, '')
            ) @@ s.query_ts
            or l.brand ilike s.query_like
            or l.model ilike s.query_like
            or l.reference ilike s.query_like,
            false
          )
        )
      order by l.browse_score desc, l.created_at desc, l.id desc
      limit v_limit
    )
    select
      page.id,
      page.dealer_id,
      d.name,
      d.logo_url,
      page.brand,
      page.model,
      page.reference,
      page.year,
      page.price_cents,
      page.price_usd_cents,
      page.currency,
      page.source_url,
      page.created_at,
      page.pacific_day,
      p.source_url,
      p.storage_path,
      p.card_path,
      page.browse_score
    from page
    left join public.dealers d on d.id = page.dealer_id
    left join lateral (
      select ph.source_url, ph.storage_path, ph.card_path
      from public.listing_photos ph
      where ph.listing_id = page.id
      order by ph.position
      limit 1
    ) p on true
    order by page.browse_score desc, page.created_at desc, page.id desc;
    return;
  end if;

  return query
  with page as materialized (
    select
      l.id,
      l.dealer_id,
      l.brand,
      l.model,
      l.reference,
      l.year,
      l.price_cents,
      l.price_usd_cents,
      l.currency,
      l.source_url,
      l.created_at,
      l.pacific_day,
      l.browse_score
    from public.listings l
    where (
        p_after_id is null
        or l.browse_score < p_after_score
        or (l.browse_score = p_after_score and l.created_at < p_after_at)
        or (
          l.browse_score = p_after_score
          and l.created_at = p_after_at
          and l.id < p_after_id
        )
      )
      and (not s.has_styles or l.style = any (s.styles))
      and (not s.has_materials or l.case_material = any (s.materials))
      and (not s.has_windings or l.winding = any (s.windings))
      and (not s.has_complications or coalesce(l.complications @> s.complications, false))
      and (
        not s.has_prices
        or coalesce(
          (
            case
              when l.price_cents is null then null
              when l.currency is null or l.currency = 'USD' then l.price_cents
              else l.price_usd_cents
            end
          )::numeric <@ any (s.price_ranges),
          false
        )
      )
      and (not s.has_sizes or coalesce(l.case_size_mm <@ any (s.size_ranges), false))
      and (not s.has_eras or coalesce(l.year <@ any (s.era_ranges), false))
      and (
        s.query_text is null
        or coalesce(
          to_tsvector(
            'english',
            coalesce(l.brand, '') || ' ' || coalesce(l.model, '') || ' ' || coalesce(l.reference, '')
          ) @@ s.query_ts
          or l.brand ilike s.query_like
          or l.model ilike s.query_like
          or l.reference ilike s.query_like,
          false
        )
      )
    order by l.browse_score desc, l.created_at desc, l.id desc
    limit v_limit
  )
  select
    page.id,
    page.dealer_id,
    d.name,
    d.logo_url,
    page.brand,
    page.model,
    page.reference,
    page.year,
    page.price_cents,
    page.price_usd_cents,
    page.currency,
    page.source_url,
    page.created_at,
    page.pacific_day,
    p.source_url,
    p.storage_path,
    p.card_path,
    page.browse_score
  from page
  left join public.dealers d on d.id = page.dealer_id
  left join lateral (
    select ph.source_url, ph.storage_path, ph.card_path
    from public.listing_photos ph
    where ph.listing_id = page.id
    order by ph.position
    limit 1
  ) p on true
  order by page.browse_score desc, page.created_at desc, page.id desc;
end;
$$;

create or replace function public.listing_facets_v2(
  p_spec jsonb default '{}'::jsonb,
  p_exclude_swiped boolean default false,
  p_exclude_own boolean default true
)
returns table (kind text, value text, label text, count bigint)
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  s record;
  v_exclude_swiped boolean := coalesce(p_exclude_swiped, false);
  v_exclude_own boolean := coalesce(p_exclude_own, true);
  v_uid uuid := (select auth.uid());
begin
  select * into s from listing_filter.parse_spec(coalesce(p_spec, '{}'::jsonb));

  return query
  with scoped as materialized (
    select
      l.id,
      l.brand_key,
      l.brand,
      l.dealer_id,
      d.name as dealer_name,
      l.style,
      l.case_material,
      l.winding,
      l.complications,
      (not s.has_brands or coalesce(l.brand_key = any (s.brands), false)) as m_brand,
      (not s.has_dealers or coalesce(l.dealer_id = any (s.dealer_ids), false)) as m_dealer,
      (not s.has_styles or coalesce(l.style = any (s.styles), false)) as m_style,
      (not s.has_materials or coalesce(l.case_material = any (s.materials), false)) as m_material,
      (not s.has_windings or coalesce(l.winding = any (s.windings), false)) as m_winding,
      (not s.has_complications or coalesce(l.complications @> s.complications, false)) as m_comp
    from public.listings l
    join public.dealers d on d.id = l.dealer_id
    where l.status = 'active'
      and l.sold_at is null
      and d.permission = 'approved'
      and (not v_exclude_own or v_uid is null or d.claimed_by is distinct from v_uid)
      and (
        not v_exclude_swiped
        or v_uid is null
        or not exists (
          select 1
          from public.swipes sw
          where sw.listing_id = l.id
            and sw.actor_id = v_uid
        )
      )
      and (
        not s.has_prices
        or coalesce(
          (
            case
              when l.price_cents is null then null
              when l.currency is null or l.currency = 'USD' then l.price_cents
              else l.price_usd_cents
            end
          )::numeric <@ any (s.price_ranges),
          false
        )
      )
      and (not s.has_sizes or coalesce(l.case_size_mm <@ any (s.size_ranges), false))
      and (not s.has_eras or coalesce(l.year <@ any (s.era_ranges), false))
      and (
        s.query_text is null
        or coalesce(
          to_tsvector(
            'english',
            coalesce(l.brand, '') || ' ' || coalesce(l.model, '') || ' ' || coalesce(l.reference, '')
          ) @@ s.query_ts
          or l.brand ilike s.query_like
          or l.model ilike s.query_like
          or l.reference ilike s.query_like,
          false
        )
      )
  ),
  facet as (
    select
      'brand'::text as kind,
      g.value,
      case when g.value = '' then 'Unknown' else min(g.brand) end as label,
      count(*) as n
    from (
      select
        case
          when btrim(coalesce(sc.brand_key, '')) = '' then ''
          else sc.brand_key
        end as value,
        sc.brand
      from scoped sc
      where sc.m_dealer and sc.m_style and sc.m_material and sc.m_winding and sc.m_comp
    ) g
    group by g.value

    union all

    select
      'dealer'::text,
      sc.dealer_id::text,
      min(sc.dealer_name),
      count(*)
    from scoped sc
    where sc.m_brand and sc.m_style and sc.m_material and sc.m_winding and sc.m_comp
      and sc.dealer_id is not null
    group by sc.dealer_id

    union all

    select 'dealer'::text, ''::text, 'Unknown'::text, count(*)
    from scoped sc
    where sc.m_brand and sc.m_style and sc.m_material and sc.m_winding and sc.m_comp
      and sc.dealer_id is null
    having count(*) > 0

    union all

    select
      'style'::text,
      g.value,
      case when g.value = '' then 'Unknown' else g.value end,
      count(*)
    from (
      select
        case when sc.style is null then '' else sc.style::text end as value
      from scoped sc
      where sc.m_brand and sc.m_dealer and sc.m_material and sc.m_winding and sc.m_comp
    ) g
    group by g.value

    union all

    select
      'case_material'::text,
      g.value,
      case when g.value = '' then 'Unknown' else g.value end,
      count(*)
    from (
      select
        case when sc.case_material is null then '' else sc.case_material::text end as value
      from scoped sc
      where sc.m_brand and sc.m_dealer and sc.m_style and sc.m_winding and sc.m_comp
    ) g
    group by g.value

    union all

    select
      'winding'::text,
      g.value,
      case when g.value = '' then 'Unknown' else g.value end,
      count(*)
    from (
      select
        case when sc.winding is null then '' else sc.winding::text end as value
      from scoped sc
      where sc.m_brand and sc.m_dealer and sc.m_style and sc.m_material and sc.m_comp
    ) g
    group by g.value

    union all

    select 'complication'::text, ''::text, 'Unknown'::text, count(*)
    from scoped sc
    where sc.m_brand and sc.m_dealer and sc.m_style and sc.m_material and sc.m_winding
      and cardinality(coalesce(sc.complications, '{}'::public.complication[])) = 0
    having count(*) > 0

    union all

    select
      'complication'::text,
      c.value::text,
      c.value::text,
      count(distinct sc.id)
    from scoped sc
    cross join lateral unnest(sc.complications) as c(value)
    where sc.m_brand and sc.m_dealer and sc.m_style and sc.m_material and sc.m_winding
    group by c.value
  )
  select facet.kind, facet.value, facet.label, facet.n
  from facet
  order by facet.kind, facet.n desc, facet.value;
end;
$$;
