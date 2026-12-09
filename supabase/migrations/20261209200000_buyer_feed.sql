alter table public.listings
  add column pacific_day date
  generated always as ((created_at at time zone 'America/Los_Angeles')::date) stored;

create index listings_buyer_feed_idx
  on public.listings (pacific_day desc, dealer_id, created_at desc, id desc);

create function public.buyer_feed(
  p_after_day date default 'infinity',
  p_after_dealer uuid default null,
  p_after_at timestamptz default null,
  p_after_id uuid default null,
  p_limit integer default 48
)
returns table (
  id uuid,
  dealer_id uuid,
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
  left join lateral (
    select ph.source_url, ph.storage_path
    from public.listing_photos ph
    where ph.listing_id = l.id
    order by ph.position
    limit 1
  ) p on true
  where l.pacific_day <= p_after_day
    and (
      l.pacific_day < p_after_day
      or l.dealer_id > p_after_dealer
      or (
        l.dealer_id = p_after_dealer
        and (l.created_at < p_after_at or (l.created_at = p_after_at and l.id < p_after_id))
      )
    )
  order by l.pacific_day desc, l.dealer_id, l.created_at desc, l.id desc
  limit least(greatest(coalesce(p_limit, 48), 1), 200);
$$;

revoke all on function public.buyer_feed(date, uuid, timestamptz, uuid, integer) from public;
grant execute on function public.buyer_feed(date, uuid, timestamptz, uuid, integer) to anon, authenticated, service_role;
