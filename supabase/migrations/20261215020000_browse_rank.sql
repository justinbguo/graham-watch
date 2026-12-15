-- Security definer: browse_weights grants nothing to anon or authenticated, and a shop update still has to score.

alter type public.buyer_event_surface add value if not exists 'browse';

create table public.browse_weights (
  id bigint generated always as identity primary key,
  group_key text not null,
  signal text not null,
  match text,
  min_value numeric,
  max_value numeric,
  points integer not null,
  reduce text not null default 'max',
  constraint browse_weights_signal check (signal in (
    'brand',
    'caliber',
    'caliber_present',
    'reference',
    'text',
    'year',
    'case_mm',
    'price_usd_cents',
    'complication',
    'complication_empty',
    'winding',
    'photo_count'
  )),
  constraint browse_weights_reduce check (reduce in ('max', 'min', 'sum'))
);

alter table public.browse_weights enable row level security;

revoke all on table public.browse_weights from public, anon, authenticated;
grant select, insert, update, delete on table public.browse_weights to service_role;
grant usage, select on sequence public.browse_weights_id_seq to service_role;

create function public.browse_fold(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$
  select translate(
    lower(coalesce(p_text, '')),
    'àáâäãåéèêëíìîïóòôöõúùûüýÿçñ',
    'aaaaaaeeeeiiiiooooouuuuyycn'
  );
$$;

revoke all on function public.browse_fold(text) from public, anon, authenticated, service_role;

create function public.browse_has_token(p_haystack text, p_token text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  folded text := public.browse_fold(p_haystack);
  token text := public.browse_fold(p_token);
  start_at integer := 1;
  found integer;
begin
  if token = '' then
    return false;
  end if;
  loop
    found := position(token in substring(folded from start_at));
    if found = 0 then
      return false;
    end if;
    found := start_at + found - 1;
    if (found = 1 or substring(folded, found - 1, 1) !~ '[a-z0-9]')
      and (
        found + char_length(token) > char_length(folded)
        or substring(folded, found + char_length(token), 1) !~ '[a-z0-9]'
      )
    then
      return true;
    end if;
    start_at := found + 1;
  end loop;
end;
$$;

revoke all on function public.browse_has_token(text, text) from public, anon, authenticated, service_role;

create function public.listing_browse_points(p_listing public.listings)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(bucket.points), 0)::integer
  from (
    select case
      when bool_or(w.reduce = 'sum') then sum(w.points)
      when bool_or(w.reduce = 'min') then min(w.points)
      else max(w.points)
    end as points
    from public.browse_weights w
    where case w.signal
      when 'brand' then public.browse_has_token(p_listing.brand, w.match)
      when 'caliber' then public.browse_has_token(p_listing.caliber, w.match)
      when 'caliber_present' then nullif(btrim(coalesce(p_listing.caliber, '')), '') is not null
      when 'reference' then public.browse_has_token(
        concat_ws(' ', p_listing.reference, p_listing.model),
        w.match
      )
      when 'text' then public.browse_has_token(
        concat_ws(
          ' ',
          p_listing.brand,
          p_listing.model,
          p_listing.reference,
          p_listing.caliber,
          p_listing.description
        ),
        w.match
      )
      when 'year' then p_listing.year is not null
        and (w.min_value is null or p_listing.year >= w.min_value)
        and (w.max_value is null or p_listing.year <= w.max_value)
      when 'case_mm' then p_listing.case_size_mm is not null
        and (w.min_value is null or p_listing.case_size_mm >= w.min_value)
        and (w.max_value is null or p_listing.case_size_mm <= w.max_value)
      when 'price_usd_cents' then p_listing.price_usd_cents is not null
        and (w.min_value is null or p_listing.price_usd_cents >= w.min_value)
        and (w.max_value is null or p_listing.price_usd_cents <= w.max_value)
      when 'complication' then w.match is not null and w.match = any (p_listing.complications::text[])
      when 'complication_empty' then coalesce(cardinality(p_listing.complications), 0) = 0
      when 'winding' then w.match is not null and p_listing.winding::text = w.match
      when 'photo_count' then
        (w.min_value is null or p_listing.photo_count >= w.min_value)
        and (w.max_value is null or p_listing.photo_count <= w.max_value)
      else false
    end
    group by w.group_key
  ) bucket;
$$;

revoke all on function public.listing_browse_points(public.listings) from public, anon, authenticated, service_role;

create function public.listings_rank_browse()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.browse_score := public.listing_browse_points(new);
  return new;
end;
$$;

revoke all on function public.listings_rank_browse() from public, anon, authenticated, service_role;

alter table public.listings
  add column browse_score integer not null default 0;

create trigger listings_rank_browse
before insert or update on public.listings
for each row execute function public.listings_rank_browse();

create index listings_browse_idx
  on public.listings (browse_score desc, created_at desc, id desc);

create function public.refresh_browse_scores()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  updated integer;
begin
  update public.listings
  set browse_score = public.listing_browse_points(listings)
  where id is not null;
  get diagnostics updated = row_count;
  return updated;
end;
$$;

revoke all on function public.refresh_browse_scores() from public, anon, authenticated;
grant execute on function public.refresh_browse_scores() to service_role;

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
    l.browse_score
  from public.listings l
  left join public.dealers d on d.id = l.dealer_id
  left join lateral (
    select ph.source_url, ph.storage_path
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
