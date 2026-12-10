import { spawnSync } from 'node:child_process';

import { config } from './_supabase.mjs';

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

function psql(sql) {
  const ran = spawnSync(
    'docker',
    ['exec', '-i', database, 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'],
    { encoding: 'utf8', input: sql },
  );
  return ran;
}

function fail(ran, label) {
  process.stdout.write(ran.stdout ?? '');
  process.stderr.write(ran.stderr ?? '');
  console.error(label);
  process.exit(ran.status ?? 1);
}

const proof = psql(String.raw`
begin;

do $proof$
declare
  claim jsonb;
  preview jsonb;
  dispatched bigint;
  before_count bigint;
  after_count bigint;
  jobs integer;
  nights integer;
begin
  if public.catalogue_refresh_due('2026-12-11 06:00:00+00') is distinct from true then
    raise exception '22:00 PST was not due';
  end if;
  if public.catalogue_refresh_due('2026-07-11 05:00:00+00') is distinct from true then
    raise exception '22:00 PDT was not due';
  end if;
  if public.catalogue_refresh_due('2026-12-11 05:00:00+00') is distinct from false then
    raise exception '21:00 PST was due';
  end if;
  if public.catalogue_refresh_due('2026-07-11 06:00:00+00') is distinct from false then
    raise exception '23:00 PDT was due';
  end if;
  if public.catalogue_refresh_due('2026-12-11 06:29:00+00') is distinct from true then
    raise exception '22:29 Pacific was not due';
  end if;
  if public.catalogue_refresh_due('2026-12-11 06:30:00+00') is distinct from false then
    raise exception '22:30 Pacific was due';
  end if;

  begin
    perform public.claim_catalogue_refresh(false, '   ', '2026-12-11 06:00:00+00');
    raise exception 'empty holder was accepted';
  exception
    when sqlstate '22023' then
      null;
  end;

  claim := public.claim_catalogue_refresh(false, 'run-a', '2026-12-11 06:00:00+00');
  if claim->>'run' is distinct from 'true'
    or claim->>'reason' is distinct from 'claimed'
    or claim->>'pacific_night' is distinct from '2026-12-10' then
    raise exception 'claim %', claim;
  end if;

  claim := public.claim_catalogue_refresh(false, 'run-b', '2026-12-11 10:00:00+00');
  if claim->>'run' is distinct from 'false'
    or claim->>'reason' is distinct from 'in_progress'
    or claim->>'pacific_night' is distinct from '2026-12-10' then
    raise exception 'second claim %', claim;
  end if;

  perform public.finish_catalogue_refresh('2026-12-10');
  if (select finished_at from public.catalogue_refresh_nights where pacific_night = date '2026-12-10') is null then
    raise exception 'finish left the night open';
  end if;

  select count(*) into nights from public.catalogue_refresh_nights;
  perform public.finish_catalogue_refresh('1999-01-01');
  if (select count(*) from public.catalogue_refresh_nights) is distinct from nights then
    raise exception 'finish inserted a missing night';
  end if;

  claim := public.claim_catalogue_refresh(false, 'run-c', '2026-12-11 10:30:00+00');
  if claim->>'run' is distinct from 'false' or claim->>'reason' is distinct from 'finished' then
    raise exception 'finished claim %', claim;
  end if;

  claim := public.claim_catalogue_refresh(true, 'run-d', '2026-12-11 11:00:00+00');
  if claim->>'run' is distinct from 'true'
    or claim->>'reason' is distinct from 'forced'
    or claim->>'pacific_night' is distinct from '2026-12-10' then
    raise exception 'force %', claim;
  end if;
  if (select finished_at from public.catalogue_refresh_nights where pacific_night = date '2026-12-10') is not null then
    raise exception 'force left finished_at set';
  end if;
  if (select holder from public.catalogue_refresh_nights where pacific_night = date '2026-12-10') is distinct from 'run-d' then
    raise exception 'force did not take the holder';
  end if;

  claim := public.claim_catalogue_refresh(false, 'run-e', '2026-12-12 06:00:00+00');
  if claim->>'run' is distinct from 'true'
    or claim->>'reason' is distinct from 'claimed'
    or claim->>'pacific_night' is distinct from '2026-12-11' then
    raise exception 'next night %', claim;
  end if;

  claim := public.claim_catalogue_refresh(false, 'run-f', '2026-12-11 16:00:00+00');
  if claim->>'run' is distinct from 'true'
    or claim->>'reason' is distinct from 'took_over'
    or claim->>'pacific_night' is distinct from '2026-12-10' then
    raise exception 'takeover %', claim;
  end if;

  claim := public.claim_catalogue_refresh(false, 'run-g', '2026-12-11 17:00:00+00');
  if claim->>'run' is distinct from 'false'
    or claim->>'reason' is distinct from 'in_progress'
    or claim->>'pacific_night' is distinct from '2026-12-10' then
    raise exception '9 AM night %', claim;
  end if;

  preview := public.catalogue_refresh_dispatch_preview();
  if preview->>'token_set' is distinct from 'false' then
    raise exception 'token_set %', preview->>'token_set';
  end if;
  if preview->>'url' is distinct from 'https://api.github.com/repos/justinbguo/graham-watch/actions/workflows/refresh.yml/dispatches' then
    raise exception 'url %', preview->>'url';
  end if;
  if preview->'body' is distinct from '{"ref":"main","inputs":{"force":"false"}}'::jsonb then
    raise exception 'body %', preview->'body';
  end if;
  if preview::text ilike '%bearer%' or preview ? 'Authorization' then
    raise exception 'preview contains a bearer token';
  end if;
  if preview - 'due' - 'url' - 'body' - 'token_set' <> '{}'::jsonb then
    raise exception 'preview has extra keys %', preview;
  end if;

  select count(*) into before_count
  from net.http_request_queue
  where url ilike '%github.com%';
  dispatched := public.dispatch_catalogue_refresh();
  if dispatched is not null then
    raise exception 'dispatch returned %', dispatched;
  end if;
  select count(*) into after_count
  from net.http_request_queue
  where url ilike '%github.com%';
  if before_count is distinct from after_count then
    raise exception 'dispatch queued a github.com request';
  end if;

  select count(*) into jobs
  from cron.job
  where (jobname, schedule) in (
    ('catalogue-refresh-utc-5', '0 5 * * *'),
    ('catalogue-refresh-utc-6', '0 6 * * *')
  )
    and command like '%public.dispatch_catalogue_refresh()%';
  if jobs is distinct from 2 then
    raise exception 'cron jobs %', jobs;
  end if;
end;
$proof$;

rollback;
`);

if (proof.status !== 0) fail(proof, 'catalogue refresh clock proof failed');

const anonClaim = psql(`
set role anon;
select public.claim_catalogue_refresh(false, 'anon', timestamptz '2026-12-11 06:00:00+00');
`);
if (anonClaim.status === 0 || !/permission denied/i.test(`${anonClaim.stderr}\n${anonClaim.stdout}`)) {
  fail(anonClaim, 'anon was able to claim a catalogue night');
}

const anonDispatch = psql(`
set role anon;
select public.dispatch_catalogue_refresh();
`);
if (anonDispatch.status === 0 || !/permission denied/i.test(`${anonDispatch.stderr}\n${anonDispatch.stdout}`)) {
  fail(anonDispatch, 'anon was able to dispatch a catalogue refresh');
}

console.log('catalogue refresh clock proof passed');
