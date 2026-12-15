alter table public.listings
  add column on_new boolean not null default true;

create function public.listings_keep_on_new()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if coalesce(current_setting('graham.sync', true), '') is distinct from 'on' then
    new.on_new := old.on_new;
  end if;
  return new;
end;
$$;

revoke all on function public.listings_keep_on_new() from public, anon, authenticated, service_role;

create trigger listings_keep_on_new
before update of on_new on public.listings
for each row
execute function public.listings_keep_on_new();

create or replace function public.apply_source_item(p_source_item_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  item public.source_items;
  fields jsonb;
  target uuid;
  actor uuid := (select auth.uid());
  request_role text;
begin
  select * into item from public.source_items where id = p_source_item_id;
  if item.id is null then
    raise exception 'No such catalogue item.';
  end if;

  if item.hold_reason is not null
    and not (item.hold_reason = 'baseline' and item.listing_id is null) then
    raise exception 'Held catalogue item (%) is not published.', item.hold_reason
      using errcode = 'check_violation';
  end if;

  if actor is null then
    select coalesce(d.claimed_by, d.created_by) into actor
    from public.dealers d
    where d.id = item.dealer_id;

    if actor is null then
      request_role := nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role';
      if request_role is not null and request_role <> 'service_role' then
        raise exception 'Sign in first.' using errcode = '42501';
      end if;
    end if;
  elsif not public.controls_dealer(item.dealer_id) then
    raise exception 'You do not manage that shop.' using errcode = '42501';
  end if;

  if item.extracted is null then
    raise exception 'That watch has not been read yet.';
  end if;

  fields := item.extracted;
  target := item.listing_id;

  perform set_config('graham.sync', 'on', true);

  if target is null then
    insert into public.listings (
      dealer_id, imported_by, source_url, brand, model, reference, year, caliber,
      winding, case_size_mm, case_material, dial_color, style, complications,
      condition, has_box, has_papers, price_cents, currency, description, on_new
    )
    values (
      item.dealer_id,
      actor,
      item.source_url,
      fields ->> 'brand',
      fields ->> 'model',
      fields ->> 'reference',
      (fields ->> 'year')::integer,
      fields ->> 'caliber',
      (fields ->> 'winding')::public.winding,
      (fields ->> 'case_size_mm')::numeric,
      (fields ->> 'case_material')::public.case_material,
      (fields ->> 'dial_color')::public.dial_color,
      (fields ->> 'style')::public.watch_style,
      coalesce(
        (select array_agg(value::public.complication)
         from jsonb_array_elements_text(fields -> 'complications')),
        '{}'
      ),
      fields ->> 'condition',
      (fields ->> 'has_box')::boolean,
      (fields ->> 'has_papers')::boolean,
      (fields ->> 'price_cents')::bigint,
      coalesce(fields ->> 'currency', 'USD'),
      fields ->> 'description',
      item.hold_reason is distinct from 'baseline'
    )
    returning id into target;
  else
    update public.listings l set
      brand = public.keep_edit(l.edited_fields, 'brand', l.brand, fields ->> 'brand'),
      model = public.keep_edit(l.edited_fields, 'model', l.model, fields ->> 'model'),
      reference = public.keep_edit(l.edited_fields, 'reference', l.reference, fields ->> 'reference'),
      year = public.keep_edit(l.edited_fields, 'year', l.year, (fields ->> 'year')::integer),
      caliber = public.keep_edit(l.edited_fields, 'caliber', l.caliber, fields ->> 'caliber'),
      winding = public.keep_edit(l.edited_fields, 'winding', l.winding, (fields ->> 'winding')::public.winding),
      case_size_mm = public.keep_edit(l.edited_fields, 'case_size_mm', l.case_size_mm, (fields ->> 'case_size_mm')::numeric),
      case_material = public.keep_edit(l.edited_fields, 'case_material', l.case_material, (fields ->> 'case_material')::public.case_material),
      dial_color = public.keep_edit(l.edited_fields, 'dial_color', l.dial_color, (fields ->> 'dial_color')::public.dial_color),
      style = public.keep_edit(l.edited_fields, 'style', l.style, (fields ->> 'style')::public.watch_style),
      complications = public.keep_edit(
        l.edited_fields,
        'complications',
        l.complications,
        coalesce(
          (select array_agg(value::public.complication)
           from jsonb_array_elements_text(fields -> 'complications')),
          '{}'::public.complication[]
        )
      ),
      condition = public.keep_edit(l.edited_fields, 'condition', l.condition, fields ->> 'condition'),
      has_box = public.keep_edit(l.edited_fields, 'has_box', l.has_box, (fields ->> 'has_box')::boolean),
      has_papers = public.keep_edit(l.edited_fields, 'has_papers', l.has_papers, (fields ->> 'has_papers')::boolean),
      price_cents = public.keep_edit(l.edited_fields, 'price_cents', l.price_cents, (fields ->> 'price_cents')::bigint),
      currency = public.keep_edit(l.edited_fields, 'currency', l.currency, coalesce(fields ->> 'currency', l.currency)),
      description = public.keep_edit(l.edited_fields, 'description', l.description, fields ->> 'description'),
      source_url = public.keep_edit(l.edited_fields, 'source_url', l.source_url, item.source_url),
      brand_key = public.brand_key(
        public.keep_edit(l.edited_fields, 'brand', l.brand, fields ->> 'brand')
      )
    where l.id = target;
  end if;

  perform set_config('graham.sync', 'off', true);

  update public.source_items
  set
    listing_id = target,
    error = null,
    hold_reason = case when hold_reason = 'baseline' then null else hold_reason end
  where id = item.id;

  return target;
end;
$$;

create or replace function public.pending_source_items(
  p_dealer_id uuid,
  p_limit integer default 10
)
returns setof public.source_items
language sql
stable
security invoker
set search_path = ''
as $$
  select *
  from public.source_items s
  where s.dealer_id = p_dealer_id
    and s.publish
    and s.available
    and (
      s.hold_reason is null
      or (s.hold_reason = 'baseline' and s.listing_id is null)
    )
    and (
      s.extracted_hash is distinct from s.text_hash
      or s.applied_hash is distinct from s.content_hash
      or (
        s.listing_id is not null
        and (
          s.photos_hash is null
          or not public.listing_gallery_ready(s.listing_id)
        )
      )
    )
    and s.error is null
  order by s.first_seen_at
  limit least(greatest(p_limit, 1), 25);
$$;

create or replace function public.pending_source_item_count(p_dealer_id uuid)
returns table (pending integer, failed integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  request_role text :=
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role';
begin
  if (select auth.uid()) is null then
    if request_role is not null and request_role <> 'service_role' then
      raise exception 'You do not manage that shop.' using errcode = '42501';
    end if;
  elsif not public.controls_dealer(p_dealer_id) and not public.is_operator() then
    raise exception 'You do not manage that shop.' using errcode = '42501';
  end if;

  return query
  with shop as (
    select
      s.available,
      s.hold_reason,
      s.error,
      s.extracted_hash,
      s.text_hash,
      s.applied_hash,
      s.content_hash,
      s.photos_hash,
      s.listing_id
    from public.source_items s
    where s.dealer_id = p_dealer_id
      and s.publish
  ),
  photos as (
    select p.listing_id, count(*)::integer as n
    from public.listing_photos p
    where p.listing_id in (
      select s.listing_id
      from shop s
      where s.listing_id is not null
        and s.photos_hash is not null
    )
    group by p.listing_id
  )
  select
    count(*) filter (
      where s.available
        and (
          s.hold_reason is null
          or (s.hold_reason = 'baseline' and s.listing_id is null)
        )
        and s.error is null
        and (
          s.extracted_hash is distinct from s.text_hash
          or s.applied_hash is distinct from s.content_hash
          or (
            s.listing_id is not null
            and (
              s.photos_hash is null
              or coalesce(photos.n, 0) < 3
            )
          )
        )
    )::integer,
    count(*) filter (
      where s.available
        and (
          s.hold_reason is null
          or (s.hold_reason = 'baseline' and s.listing_id is null)
        )
        and s.error is not null
    )::integer
  from shop s
  left join photos on photos.listing_id = s.listing_id;
end;
$$;

revoke execute on function public.pending_source_item_count(uuid) from public, anon;
grant execute on function public.pending_source_item_count(uuid) to authenticated, service_role;

drop function public.buyer_feed(date, uuid, timestamptz, uuid, integer, jsonb);

create function public.buyer_feed(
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
  photo_path text
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    l.id,
    l.dealer_id,
    d.name,
    d.logo_url,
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
    p.source_url,
    p.storage_path
  from public.listings l
  left join public.dealers d on d.id = l.dealer_id
  left join lateral (
    select ph.source_url, ph.storage_path
    from public.listing_photos ph
    where ph.listing_id = l.id
    order by ph.position
    limit 1
  ) p on true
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
    and public.listing_matches(l, p_spec)
  order by l.pacific_day desc, l.dealer_id, l.created_at desc, l.id desc
  limit least(greatest(coalesce(p_limit, 48), 1), 200);
$$;

revoke all on function public.buyer_feed(date, uuid, timestamptz, uuid, integer, jsonb) from public;
grant execute on function public.buyer_feed(date, uuid, timestamptz, uuid, integer, jsonb) to anon, authenticated, service_role;

create or replace function public.drop_candidate_listings(p_now timestamptz)
returns table (
  id uuid,
  dealer_id uuid,
  created_at timestamptz,
  status public.listing_status,
  sold_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_now is null then
    raise exception 'p_now is required' using errcode = '22023';
  end if;

  return query
  select
    l.id,
    l.dealer_id,
    l.created_at,
    l.status,
    l.sold_at
  from public.listings l
  where public.listing_on_deck(l)
    and l.on_new
    and l.created_at >= p_now - public.drop_max_age()
    and exists (
      select 1
      from public.dealer_follows f
      where f.dealer_id = l.dealer_id
    )
  order by l.id;
end;
$$;

revoke all on function public.drop_candidate_listings(timestamptz) from public, anon, authenticated;
grant execute on function public.drop_candidate_listings(timestamptz) to service_role;
