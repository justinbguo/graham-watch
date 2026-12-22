import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

import { config } from './_supabase.mjs';

const migration = readFileSync(
  new URL('../supabase/migrations/20261207190000_under_33mm_hold.sql', import.meta.url),
  'utf8',
);
const backfill = migration.slice(migration.indexOf('update public.source_items'));
const backfillStmt = backfill.slice(0, backfill.indexOf(';') + 1);
if (!backfillStmt.includes("hold_reason = 'under_33mm'") || backfillStmt.includes('sold_at')) {
  console.error(backfillStmt);
  process.exit(1);
}

if (!config().isLocal) {
  console.error(`Refusing to run: ${config().url} is not the local stack.`);
  process.exit(1);
}

const listed = spawnSync('docker', ['ps', '--format', '{{.Names}}'], { encoding: 'utf8' });
const database = listed.stdout
  .split('\n')
  .find((name) => name.startsWith('supabase_db_'));
if (!database) {
  console.error(listed.stderr || 'No local Supabase database container is running.');
  process.exit(1);
}

const sql = String.raw`
begin;

create or replace function public.proof_slow_source_update()
returns trigger
language plpgsql
as $$
begin
  perform pg_sleep(0.008);
  return new;
end;
$$;

create trigger proof_slow_source_update
  before update on public.source_items
  for each row
  execute function public.proof_slow_source_update();

do $proof$
declare
  owner uuid := '5eed0000-0000-4000-8000-000000000001';
  shop uuid := '11111111-1111-4111-8111-111111111111';
  stamp timestamptz := '2026-11-26T16:12:17Z';
  older timestamptz := '2026-11-25T16:12:17Z';
  seen uuid[];
  whole jsonb;
begin
  insert into public.dealers (id, name, website, permission, created_by)
  values (shop, 'Chunk Proof', 'https://chunk-proof.test', 'approved', owner);

  insert into public.listings (dealer_id, imported_by, source_url, brand, currency)
  select shop, owner, 'https://chunk-proof.test/w/' || g, 'Proof', 'USD'
  from generate_series(1, 4) as g;

  insert into public.source_items (
    dealer_id, provider, external_id, source_url, raw, text_hash, content_hash,
    available, publish, hold_reason, listing_id, last_seen_at
  )
  select
    shop,
    'shopify',
    'proof:' || g,
    'https://chunk-proof.test/w/' || g,
    jsonb_build_object('body', repeat('x', 2000)),
    't',
    'c',
    true,
    true,
    case when g = 4 then 'strap' else null end,
    (select l.id from public.listings l where l.dealer_id = shop and l.source_url = 'https://chunk-proof.test/w/' || g),
    case when g = 3 then older else stamp end
  from generate_series(1, 4) as g;

  select array_agg(id order by external_id)
    into seen
  from public.source_items
  where dealer_id = shop
    and external_id in ('proof:1', 'proof:2', 'proof:4');

  whole := public.sync_source_availability(shop, seen, true);
  if (whole->>'retired')::int <> 2 then
    raise exception 'one availability call retired %, expected 2', whole->>'retired';
  end if;

  update public.listings
  set sold_at = null, sold_source = null, availability_checked_at = null
  where dealer_id = shop;
  update public.source_items
  set last_seen_at = case when external_id = 'proof:3' then older else stamp end
  where dealer_id = shop;

  perform public.sync_source_availability(shop, seen[1:2], false);
  perform public.sync_source_availability(shop, seen[3:3], false);
  perform public.sync_source_availability(shop, seen[1:1], true);

  if (select count(*) from public.listings where dealer_id = shop and sold_source = 'missing_from_catalog') <> 1 then
    raise exception 'split availability retired the wrong missing rows';
  end if;
  if (select count(*) from public.listings where dealer_id = shop and sold_source = 'not_a_watch') <> 1 then
    raise exception 'split availability did not withdraw the held listing';
  end if;
  if (select count(*) from public.listings where dealer_id = shop and sold_at is null) <> 2 then
    raise exception 'split availability sold a listing that was still in the read';
  end if;

  delete from public.source_items where dealer_id = shop;
  delete from public.listings where dealer_id = shop;

  insert into public.source_items (
    dealer_id, provider, external_id, source_url, raw, text_hash, content_hash,
    available, publish, hold_reason, last_seen_at
  )
  select
    shop, 'shopify', 'held:' || g, 'https://chunk-proof.test/h/' || g,
    jsonb_build_object('body', repeat('y', 4000)),
    't', 'c', false, true, 'accessory', stamp
  from generate_series(1, 400) as g;
end;
$proof$;

savepoint wide;
set local statement_timeout = '2000ms';
\set ON_ERROR_STOP off
update public.source_items
set publish = false
where dealer_id = '11111111-1111-4111-8111-111111111111'
  and hold_reason is not null;
\set ON_ERROR_STOP on
rollback to savepoint wide;

set local statement_timeout = '2000ms';
update public.source_items
set publish = false
where id in (
  select id from public.source_items
  where dealer_id = '11111111-1111-4111-8111-111111111111'
    and publish and hold_reason is not null
  order by id
  limit 100
);
update public.source_items
set publish = false
where id in (
  select id from public.source_items
  where dealer_id = '11111111-1111-4111-8111-111111111111'
    and publish and hold_reason is not null
  order by id
  limit 100
);
update public.source_items
set publish = false
where id in (
  select id from public.source_items
  where dealer_id = '11111111-1111-4111-8111-111111111111'
    and publish and hold_reason is not null
  order by id
  limit 100
);
update public.source_items
set publish = false
where id in (
  select id from public.source_items
  where dealer_id = '11111111-1111-4111-8111-111111111111'
    and publish and hold_reason is not null
  order by id
  limit 100
);

do $check$
begin
  if (
    select count(*)
    from public.source_items
    where dealer_id = '11111111-1111-4111-8111-111111111111'
      and publish
  ) <> 0 then
    raise exception 'chunked update left publish true';
  end if;
end;
$check$;

do $modern$
declare
  shop uuid := '11111111-1111-4111-8111-111111111111';
  owner uuid := '5eed0000-0000-4000-8000-000000000001';
  modern_listing uuid;
  strap_listing uuid;
  dial_listing uuid;
  undated_listing uuid;
  stamp timestamptz := '2026-11-26T16:12:17Z';
begin
  insert into public.listings (dealer_id, imported_by, source_url, brand, currency, status)
  values
    (shop, owner, 'https://chunk-proof.test/modern', 'Tudor', 'USD', 'active'),
    (shop, owner, 'https://chunk-proof.test/strap', 'Strap', 'USD', 'active'),
    (shop, owner, 'https://chunk-proof.test/dial', 'Omega', 'USD', 'active'),
    (shop, owner, 'https://chunk-proof.test/undated', 'Cartier', 'USD', 'active');

  select id into modern_listing
  from public.listings
  where dealer_id = shop and source_url = 'https://chunk-proof.test/modern';
  select id into strap_listing
  from public.listings
  where dealer_id = shop and source_url = 'https://chunk-proof.test/strap';
  select id into dial_listing
  from public.listings
  where dealer_id = shop and source_url = 'https://chunk-proof.test/dial';
  select id into undated_listing
  from public.listings
  where dealer_id = shop and source_url = 'https://chunk-proof.test/undated';

  insert into public.source_items (
    dealer_id, provider, external_id, source_url, raw, text_hash, content_hash,
    available, publish, hold_reason, listing_id, last_seen_at
  )
  values
    (
      shop, 'shopify', 'modern:1', 'https://chunk-proof.test/modern',
      jsonb_build_object('title', 'Tudor Royal'), 't', 'c',
      true, false, 'modern', modern_listing, stamp
    ),
    (
      shop, 'shopify', 'strap:1', 'https://chunk-proof.test/strap',
      jsonb_build_object('title', 'Leather strap'), 't', 'c',
      true, false, 'strap', strap_listing, stamp
    ),
    (
      shop, 'shopify', 'dial:1', 'https://chunk-proof.test/dial',
      jsonb_build_object('title', 'Omega Speedmaster'), 't', 'c',
      true, false, 'refinished_dial', dial_listing, stamp
    ),
    (
      shop, 'shopify', 'undated:1', 'https://chunk-proof.test/undated',
      jsonb_build_object('title', 'Cartier Tank Solo'), 't', 'c',
      true, false, 'undated', undated_listing, stamp
    );

  perform public.sync_source_availability(shop, array[]::uuid[], false);

  if (select status from public.listings where id = modern_listing) is distinct from 'active' then
    raise exception 'a modern hold changed listing status';
  end if;
  if (select sold_at from public.listings where id = modern_listing) is not null then
    raise exception 'a modern hold sold the listing';
  end if;
  if (select status from public.listings where id = dial_listing) is distinct from 'active' then
    raise exception 'a refinished dial hold changed listing status';
  end if;
  if (select sold_at from public.listings where id = dial_listing) is not null then
    raise exception 'a refinished dial hold sold the listing';
  end if;
  if (select status from public.listings where id = undated_listing) is distinct from 'active' then
    raise exception 'an undated hold changed listing status';
  end if;
  if (select sold_at from public.listings where id = undated_listing) is not null then
    raise exception 'an undated hold sold the listing';
  end if;
  if (select sold_source from public.listings where id = strap_listing) is distinct from 'not_a_watch' then
    raise exception 'a strap hold was not withdrawn';
  end if;
  if (select status from public.listings where id = strap_listing) is distinct from 'active' then
    raise exception 'withdrawing a strap changed listing status';
  end if;
end;
$modern$;

set local statement_timeout = '120s';

insert into public.dealers (id, name, website, permission, created_by)
values (
  '22222222-2222-4222-8222-222222222222',
  'Connoisseur Sized',
  'https://sized.example',
  'approved',
  '5eed0000-0000-4000-8000-000000000001'
);

insert into public.listings (dealer_id, imported_by, source_url, brand, currency)
select
  '22222222-2222-4222-8222-222222222222',
  '5eed0000-0000-4000-8000-000000000001',
  'https://sized.test/w/' || g,
  'Sized',
  'USD'
from generate_series(1, 250) as g;

insert into public.source_items (
  dealer_id, provider, external_id, source_url, raw, text_hash, content_hash,
  available, publish, hold_reason, listing_id, last_seen_at
)
select
  '22222222-2222-4222-8222-222222222222',
  'shopify',
  'sized:' || g,
  'https://sized.test/w/' || g,
  jsonb_build_object('body', repeat('x', 400)),
  't',
  'c',
  true,
  g <= 250,
  case when g <= 250 then 'strap' else null end,
  l.id,
  case when g % 3 = 0 then '2026-11-19T15:22:39Z'::timestamptz else '2026-11-30T18:25:27Z'::timestamptz end
from generate_series(1, 5214) as g
left join public.listings l
  on l.dealer_id = '22222222-2222-4222-8222-222222222222'
 and l.source_url = 'https://sized.test/w/' || g;

analyze public.source_items;

set local statement_timeout = '8s';

do $plan$
declare
  plan text;
begin
  execute $q$
    explain (format json)
    select id from public.source_items
    where dealer_id = '22222222-2222-4222-8222-222222222222'
      and publish
      and hold_reason is not null
    order by id
    limit 1000
  $q$ into plan;
  if position('source_items_queued_hold_idx' in plan) = 0 then
    raise exception 'queued hold page did not use the partial index: %', plan;
  end if;

  execute $q$
    explain (format json)
    select id from public.source_items
    where dealer_id = '22222222-2222-4222-8222-222222222222'
      and last_seen_at >= '2026-11-30T18:25:27Z'
    order by last_seen_at, id
    limit 1000
  $q$ into plan;
  if position('source_items_dealer_seen_idx' in plan) = 0 then
    raise exception 'seen page did not use the seen index: %', plan;
  end if;

  perform id
  from public.source_items
  where dealer_id = '22222222-2222-4222-8222-222222222222'
    and publish
    and hold_reason is not null
  order by id
  limit 1000;

  perform id
  from public.source_items
  where dealer_id = '22222222-2222-4222-8222-222222222222'
    and last_seen_at >= '2026-11-30T18:25:27Z'
  order by last_seen_at, id
  limit 1000;
end;
$plan$;

insert into public.listings (dealer_id, imported_by, source_url, brand, currency)
values (
  '22222222-2222-4222-8222-222222222222',
  '5eed0000-0000-4000-8000-000000000001',
  'https://sized.test/w/251',
  'Sized',
  'USD'
);

do $adopt$
declare
  adopted integer;
  linked uuid;
begin
  adopted := public.adopt_existing_listings('22222222-2222-4222-8222-222222222222');
  if adopted <> 1 then
    raise exception 'adopt linked %, expected the one free listing', adopted;
  end if;
  select listing_id into linked
  from public.source_items
  where dealer_id = '22222222-2222-4222-8222-222222222222'
    and external_id = 'sized:251';
  if linked is null then
    raise exception 'adopt did not store the listing';
  end if;
  if (
    select publish
    from public.source_items
    where dealer_id = '22222222-2222-4222-8222-222222222222'
      and external_id = 'sized:251'
  ) is not true then
    raise exception 'adopt did not queue the linked row';
  end if;
end;
$adopt$;

create or replace function public.proof_slow_listing_update()
returns trigger
language plpgsql
as $fn$
begin
  perform pg_sleep(0.025);
  return new;
end;
$fn$;

create trigger proof_slow_listing_update
  before update on public.listings
  for each row
  execute function public.proof_slow_listing_update();

create temp table proof_sweep (id serial, body jsonb);

set local statement_timeout = '4s';

insert into proof_sweep (body)
select public.sync_source_availability(
  '22222222-2222-4222-8222-222222222222',
  array[]::uuid[],
  false
);

insert into proof_sweep (body)
select public.sync_source_availability(
  '22222222-2222-4222-8222-222222222222',
  array[]::uuid[],
  false
);

insert into proof_sweep (body)
select public.sync_source_availability(
  '22222222-2222-4222-8222-222222222222',
  array[]::uuid[],
  false
);

set local statement_timeout = '30s';

do $sized$
declare
  shop uuid := '22222222-2222-4222-8222-222222222222';
  first jsonb;
  third jsonb;
  withdrawn integer;
begin
  select body into first from proof_sweep order by id limit 1;
  select body into third from proof_sweep order by id offset 2 limit 1;
  if (first->>'pending')::boolean is not true then
    raise exception 'a 250-hold shop finished in one availability call: %', first;
  end if;
  if (third->>'pending')::boolean then
    raise exception 'three capped calls left the sweep pending: %', third;
  end if;
  select count(*) into withdrawn
  from public.listings
  where dealer_id = shop and sold_source = 'not_a_watch';
  if withdrawn <> 250 then
    raise exception 'chunked availability withdrew %, expected 250', withdrawn;
  end if;
  if (
    select count(*)
    from public.listings
    where dealer_id = shop and status is distinct from 'active'
  ) <> 0 then
    raise exception 'withdrawing holds changed listing status';
  end if;
end;
$sized$;

do $floor$
declare
  shop uuid := '33333333-3333-4333-8333-333333333333';
  owner uuid := '5eed0000-0000-4000-8000-000000000001';
  narrow uuid;
  half uuid;
  exact uuid;
  open uuid;
  hidden uuid;
begin
  insert into public.dealers (id, name, website, permission, created_by)
  values (shop, 'Floor Proof', 'https://floor-proof.test', 'approved', owner);

  insert into public.listings (
    dealer_id, imported_by, source_url, brand, currency, status, year, case_size_mm
  )
  values
    (shop, owner, 'https://floor.test/32', 'Omega', 'USD', 'active', 1968, 32),
    (shop, owner, 'https://floor.test/32.5', 'Omega', 'USD', 'active', 1968, 32.5),
    (shop, owner, 'https://floor.test/33', 'Omega', 'USD', 'active', 1968, 33),
    (shop, owner, 'https://floor.test/open', 'Omega', 'USD', 'active', 1968, null),
    (shop, owner, 'https://floor.test/hidden', 'Omega', 'USD', 'hidden', 1968, 31);

  select id into narrow from public.listings where source_url = 'https://floor.test/32';
  select id into half from public.listings where source_url = 'https://floor.test/32.5';
  select id into exact from public.listings where source_url = 'https://floor.test/33';
  select id into open from public.listings where source_url = 'https://floor.test/open';
  select id into hidden from public.listings where source_url = 'https://floor.test/hidden';

  insert into public.listing_photos (listing_id, position, source_url)
  select listing_id, position, 'https://floor.test/' || listing_id || '/' || position || '.jpg'
  from (
    select id as listing_id from public.listings where dealer_id = shop and status = 'active'
  ) as active
  cross join generate_series(0, 2) as position;

  if public.listing_for_buyer((select l from public.listings l where l.id = narrow)) then
    raise exception 'listing_for_buyer kept 32mm';
  end if;
  if public.listing_for_buyer((select l from public.listings l where l.id = half)) then
    raise exception 'listing_for_buyer kept 32.5mm';
  end if;
  if not public.listing_for_buyer((select l from public.listings l where l.id = exact)) then
    raise exception 'listing_for_buyer dropped 33mm';
  end if;
  if not public.listing_for_buyer((select l from public.listings l where l.id = open)) then
    raise exception 'listing_for_buyer dropped a null size';
  end if;
  if public.listing_on_deck((select l from public.listings l where l.id = narrow)) then
    raise exception 'listing_on_deck kept 32mm';
  end if;
  if public.listing_on_deck((select l from public.listings l where l.id = half)) then
    raise exception 'listing_on_deck kept 32.5mm';
  end if;
  if not public.listing_on_deck((select l from public.listings l where l.id = exact)) then
    raise exception 'listing_on_deck dropped 33mm';
  end if;
  if not public.listing_on_deck((select l from public.listings l where l.id = open)) then
    raise exception 'listing_on_deck dropped a null size';
  end if;
  if public.listing_matches((select l from public.listings l where l.id = narrow), '{"sizes":["small"]}'::jsonb) then
    raise exception '33-34mm preset matched 32mm';
  end if;
  if not public.listing_matches((select l from public.listings l where l.id = exact), '{"sizes":["small"]}'::jsonb) then
    raise exception '33-34mm preset missed 33mm';
  end if;

  insert into public.source_items (
    dealer_id, provider, external_id, source_url, raw, text_hash, content_hash,
    available, publish, hold_reason, listing_id, last_seen_at
  )
  values
    (
      shop, 'shopify', 'floor:narrow', 'https://floor.test/32',
      jsonb_build_object('title', '1968 Omega 32mm'), 't', 'c',
      true, false, 'under_33mm', narrow, '2026-12-07T00:00:00Z'
    ),
    (
      shop, 'shopify', 'floor:hidden', 'https://floor.test/hidden',
      jsonb_build_object('title', '1968 Omega 31mm'), 't', 'c',
      true, false, null, hidden, '2026-12-07T00:00:00Z'
    );

  perform public.sync_source_availability(shop, array[]::uuid[], false);
  if (select sold_at from public.listings where id = narrow) is not null then
    raise exception 'an under_33mm hold sold the listing';
  end if;

  update public.source_items as s
  set hold_reason = 'under_33mm'
  from public.listings as l
  where l.id = s.listing_id
    and l.case_size_mm < 33
    and l.status = 'hidden'
    and s.dealer_id = shop;

  if (select hold_reason from public.source_items where listing_id = hidden) is distinct from 'under_33mm' then
    raise exception 'hidden sub-33mm source was not held';
  end if;
  if (select sold_at from public.listings where id = hidden) is not null then
    raise exception 'holding a hidden sub-33mm listing set sold_at';
  end if;
end;
$floor$;

create or replace function public.listing_gallery_ready(p_listing_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $slow$
begin
  perform pg_sleep(5);
  return false;
end;
$slow$;

do $count$
declare
  shop uuid := '44444444-4444-4444-8444-444444444444';
  owner uuid := '5eed0000-0000-4000-8000-000000000001';
  short_id uuid;
  ready_id uuid;
  open_id uuid;
  failed_id uuid;
  pending_n integer;
  failed_n integer;
begin
  insert into public.dealers (id, name, website, permission, created_by)
  values (shop, 'Count Proof', 'https://count-proof.test', 'approved', owner);

  insert into public.listings (dealer_id, imported_by, source_url, brand, currency, status)
  values
    (shop, owner, 'https://count.test/short', 'Omega', 'USD', 'active'),
    (shop, owner, 'https://count.test/ready', 'Omega', 'USD', 'active'),
    (shop, owner, 'https://count.test/open', 'Omega', 'USD', 'active'),
    (shop, owner, 'https://count.test/failed', 'Omega', 'USD', 'active');

  select id into short_id from public.listings where source_url = 'https://count.test/short';
  select id into ready_id from public.listings where source_url = 'https://count.test/ready';
  select id into open_id from public.listings where source_url = 'https://count.test/open';
  select id into failed_id from public.listings where source_url = 'https://count.test/failed';

  insert into public.listing_photos (listing_id, position, source_url)
  select ready_id, g, 'https://count.test/ready/' || g || '.jpg'
  from generate_series(0, 2) as g;
  insert into public.listing_photos (listing_id, position, source_url)
  select open_id, g, 'https://count.test/open/' || g || '.jpg'
  from generate_series(0, 2) as g;

  insert into public.source_items (
    dealer_id, provider, external_id, source_url, raw, text_hash, content_hash,
    extracted_hash, applied_hash, photos_hash, available, publish, listing_id, error
  ) values
    (
      shop, 'shopify', 'count:short', 'https://count.test/short',
      '{}'::jsonb, 't', 'c', 't', 'c', 'p', true, true, short_id, null
    ),
    (
      shop, 'shopify', 'count:ready', 'https://count.test/ready',
      '{}'::jsonb, 't', 'c', 't', 'c', 'p', true, true, ready_id, null
    ),
    (
      shop, 'shopify', 'count:open', 'https://count.test/open',
      '{}'::jsonb, 't', 'c', 't', 'c', null, true, true, open_id, null
    ),
    (
      shop, 'shopify', 'count:failed', 'https://count.test/failed',
      '{}'::jsonb, 't', 'c', 't', 'c', 'p', true, true, failed_id, 'unread'
    );

  perform set_config('statement_timeout', '2s', true);

  select pending, failed into pending_n, failed_n
  from public.pending_source_item_count(shop);

  if pending_n is distinct from 2 then
    raise exception 'pending count %, expected the empty gallery and the row with no photos hash', pending_n;
  end if;
  if failed_n is distinct from 1 then
    raise exception 'failed count %, expected 1', failed_n;
  end if;
end;
$count$;

rollback;
`;

const ran = spawnSync(
  'docker',
  ['exec', '-i', database, 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'],
  { encoding: 'utf8', input: sql }
);
process.stdout.write(ran.stdout ?? '');
process.stderr.write(ran.stderr ?? '');
if (ran.status !== 0) process.exit(ran.status ?? 1);
if (!/canceling statement due to statement timeout/.test(`${ran.stdout}\n${ran.stderr}`)) {
  console.error('The shop-wide update was not canceled.');
  process.exit(1);
}
console.log('refresh chunk proof passed');

function psql(input, stopOnError = true) {
  return spawnSync(
    'docker',
    ['exec', '-i', database, 'psql', '-U', 'postgres', '-d', 'postgres', ...(stopOnError ? ['-v', 'ON_ERROR_STOP=1'] : [])],
    { encoding: 'utf8', input },
  );
}

const browseSetup = psql(String.raw`
insert into public.listings (dealer_id, imported_by, brand, model, year, price_cents, currency, description, status)
select
  'ad0d7d71-741a-4b65-9465-641ed9cc0199',
  '5eed0000-0000-4000-8000-000000000001',
  'Omega',
  'Seamaster',
  1965,
  250000,
  'USD',
  repeat('vintage steel bracelet gilt dial original crown signed ', 40) || g::text,
  'active'
from generate_series(1, 2200) g;
insert into public.browse_weights (group_key, signal, match, points, reduce)
select 'tok' || g::text, 'text', 'token' || g::text, 1, 'max'
from generate_series(1, 120) g;
`);
process.stdout.write(browseSetup.stdout ?? '');
process.stderr.write(browseSetup.stderr ?? '');
if (browseSetup.status !== 0) process.exit(browseSetup.status ?? 1);

const browseFull = psql(String.raw`
set statement_timeout = '8s';
select public.refresh_browse_scores();
`, false);
const browseFullOut = `${browseFull.stdout ?? ''}\n${browseFull.stderr ?? ''}`;
if (!/canceling statement due to statement timeout/.test(browseFullOut)) {
  psql(`
    delete from public.browse_weights where group_key like 'tok%';
    delete from public.listings where brand = 'Omega' and model = 'Seamaster' and description like 'vintage steel bracelet%';
  `);
  console.error('The full browse rescore was not canceled.');
  process.exit(1);
}

let browseOffset = 0;
let browseUpdated = 0;
for (;;) {
  const chunk = psql(String.raw`
    set statement_timeout = '8s';
    with page as (
      select id from public.listings order by id offset ${browseOffset} limit 40
    )
    update public.listings l
    set browse_score = l.browse_score
    from page
    where l.id = page.id;
  `);
  if (chunk.status !== 0) {
    process.stdout.write(chunk.stdout ?? '');
    process.stderr.write(chunk.stderr ?? '');
    psql(`
      delete from public.browse_weights where group_key like 'tok%';
      delete from public.listings where brand = 'Omega' and model = 'Seamaster' and description like 'vintage steel bracelet%';
    `);
    process.exit(chunk.status ?? 1);
  }
  const matched = /UPDATE (\d+)/.exec(chunk.stdout ?? '');
  const count = matched ? Number(matched[1]) : 0;
  browseUpdated += count;
  if (count < 40) break;
  browseOffset += 40;
}

const browseCleanup = psql(`
  delete from public.browse_weights where group_key like 'tok%';
  delete from public.listings where brand = 'Omega' and model = 'Seamaster' and description like 'vintage steel bracelet%';
`);
if (browseCleanup.status !== 0) process.exit(browseCleanup.status ?? 1);
if (browseUpdated < 2200) {
  console.error(`Chunked browse rescore updated ${browseUpdated}, expected at least 2200.`);
  process.exit(1);
}
console.log('browse rescore chunk proof passed');
