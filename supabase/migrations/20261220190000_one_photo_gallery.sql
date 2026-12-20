create or replace function public.listing_gallery_ready(p_listing_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select count(*) >= 1
  from public.listing_photos
  where listing_id = p_listing_id;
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
              or coalesce(photos.n, 0) < 1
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

update public.source_items
set error = null
where error in (
  'Only 1 photograph on the page. A listing needs 3.',
  'Only 2 photographs on the page. A listing needs 3.',
  'Only 1 photographs could be stored. A listing needs 3.',
  'Only 2 photographs could be stored. A listing needs 3.'
);
