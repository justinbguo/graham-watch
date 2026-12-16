alter table public.listing_photos
  add column card_path text;

create or replace function public.replace_listing_photos(p_listing_id uuid, p_photos jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  request_role text :=
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role';
  written integer;
begin
  if actor is null then
    if request_role is not null and request_role <> 'service_role' then
      raise exception 'Sign in first.' using errcode = '42501';
    end if;

    if not exists (select 1 from public.listings where id = p_listing_id) then
      raise exception 'No such listing.';
    end if;
  elsif not exists (
    select 1
    from public.listings l
    where l.id = p_listing_id
      and public.controls_dealer(l.dealer_id)
  ) then
    raise exception 'You do not manage that listing.' using errcode = '42501';
  end if;

  delete from public.listing_photos where listing_id = p_listing_id;

  insert into public.listing_photos (listing_id, source_url, storage_path, card_path, position)
  select
    p_listing_id,
    photo ->> 'source_url',
    photo ->> 'storage_path',
    photo ->> 'card_path',
    (photo ->> 'position')::integer
  from jsonb_array_elements(p_photos) as photo;

  get diagnostics written = row_count;
  return written;
end;
$$;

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
  photo_path text,
  card_path text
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
    p.storage_path,
    p.card_path
  from public.listings l
  left join public.dealers d on d.id = l.dealer_id
  left join lateral (
    select ph.source_url, ph.storage_path, ph.card_path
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

drop function public.buyer_browse(integer, timestamptz, uuid, integer, jsonb);

create function public.buyer_browse(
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
    p.storage_path,
    p.card_path,
    l.browse_score
  from public.listings l
  left join public.dealers d on d.id = l.dealer_id
  left join lateral (
    select ph.source_url, ph.storage_path, ph.card_path
    from public.listing_photos ph
    where ph.listing_id = l.id
    order by ph.position
    limit 1
  ) p on true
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
    and public.listing_matches(l, p_spec)
  order by l.browse_score desc, l.created_at desc, l.id desc
  limit least(greatest(coalesce(p_limit, 48), 1), 200);
$$;

revoke all on function public.buyer_browse(integer, timestamptz, uuid, integer, jsonb) from public;
grant execute on function public.buyer_browse(integer, timestamptz, uuid, integer, jsonb) to anon, authenticated, service_role;
