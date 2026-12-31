import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@^2';

import { MAX_CATALOG_ITEMS, syncCatalog } from '../supabase/functions/import-listings/catalog.ts';
import { catalogueReadStoreMissing, freshRead, type OpenRead } from '../supabase/functions/import-listings/resume.ts';
import { readProfile } from '../supabase/functions/import-listings/discover.ts';
import { MAX_BATCH, publishBatch, queuePublish } from '../supabase/functions/import-listings/publish.ts';
import { config, describeTarget, serviceKey } from './_supabase.mjs';
import { fetchFrankfurter } from './fx-rates.mjs';
import {
  parseConcurrency,
  refreshShopDirect,
  runDirectRefresh,
  shopsToRefresh,
  type ApprovedDealer,
} from './refresh-direct-core.ts';
import { buildRefreshEmail, sendRefreshEmail } from './refresh-email.mjs';
import {
  healthReport,
  isSchemaMiss,
  refreshRunRow,
  shopFlags,
} from './refresh-health.mjs';
import { formatShop, refreshExitCode, refreshFailureReason } from './refresh-run.mjs';
import { isStatementTimeout, rescoreInChunks } from './browse-rescore.mjs';
import { recomputeListingUsdPrices } from './fx-recompute.mjs';

const key = serviceKey();
const { url } = config();
const dealerId = Deno.args.find((arg) => !arg.startsWith('-')) ?? null;

if (dealerId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(dealerId)) {
  console.error('That dealer id is not a UUID.');
  Deno.exit(1);
}

function annotation(level: 'warning' | 'error', title: string, message: string) {
  if (Deno.env.get('GITHUB_ACTIONS') !== 'true') return;
  const encoded = String(message)
    .replaceAll('%', '%25')
    .replaceAll('\r', '%0D')
    .replaceAll('\n', '%0A');
  console.error(`::${level} title=${title}::${encoded}`);
}

function stepSummary(markdown: string) {
  const path = Deno.env.get('GITHUB_STEP_SUMMARY');
  if (!path) return;
  Deno.writeTextFileSync(path, `${markdown}\n`, { append: true });
}

const supabase = createClient(url, key, { auth: { persistSession: false } });

console.log(describeTarget());

let query = supabase
  .from('dealers')
  .select('id, name, website, logo_url')
  .eq('permission', 'approved')
  .not('website', 'is', null)
  .order('name');
if (dealerId) query = query.eq('id', dealerId);

const { data: dealerRows, error: dealerListError } = await query;
if (dealerListError) {
  console.error(`Could not list shops: ${dealerListError.message}`);
  annotation('error', 'RefreshFailed', dealerListError.message);
  Deno.exit(1);
}

const approved = (dealerRows ?? []) as ApprovedDealer[];
if (dealerId && approved.length === 0) {
  console.error('No approved shop with that id.');
  Deno.exit(1);
}

const dealers = dealerId ? approved : await dealersDueNow(approved);
if (!dealerId && approved.length > 0 && dealers.length === 0) {
  console.log('Catalogue refresh skipped: every approved shop succeeded in the last 20 hours.');
  Deno.exit(0);
}

async function dealersDueNow(all: ApprovedDealer[]) {
  const since = new Date(Date.now() - 20 * 60 * 60 * 1000).toISOString();
  const { data, error } = await supabase
    .from('refresh_runs')
    .select('dealer_id')
    .eq('ok', true)
    .gte('finished_at', since);
  if (error) {
    console.error(`Could not read recent refreshes, so every shop runs: ${error.message}`);
    return all;
  }
  return shopsToRefresh({
    eventName: Deno.env.get('GITHUB_EVENT_NAME'),
    force: Deno.env.get('REFRESH_FORCE') === 'true',
    dealers: all,
    okDealerIds: new Set((data ?? []).map((row) => String(row.dealer_id))),
  });
}

const fxStatus = dealerId ? null : await refreshFxRates();

async function rememberIcon(client: SupabaseClient, dealer: ApprovedDealer) {
  if (dealer.logo_url) return;
  try {
    const profile = await readProfile(dealer.website, undefined, dealer.logo_url);
    const patch: Record<string, string> = {};
    if (profile.description) patch.description = profile.description;
    if (profile.instagram) patch.instagram = profile.instagram;
    if (profile.logoUrl && profile.logoUrl !== dealer.logo_url) patch.logo_url = profile.logoUrl;
    if (!Object.keys(patch).length) return;
    const { error } = await client.from('dealers').update(patch).eq('id', dealer.id);
    if (error) console.error('could not store dealer profile', error.message);
  } catch (error) {
    console.error('could not refresh dealer icon', error instanceof Error ? error.message : error);
  }
}

const concurrency = parseConcurrency(Deno.env.get('REFRESH_CONCURRENCY'));
let published = 0;
let retired = 0;
let failed = 0;
let waiting = 0;

const DIRECT_BUDGET_MS = 15 * 60_000;

async function loadCatalogueRead(client: SupabaseClient, dealerId: string): Promise<OpenRead | null> {
  const { data, error } = await client
    .from('catalogue_reads')
    .select('next_page, read_at, found, added, changed, skipped')
    .eq('dealer_id', dealerId)
    .maybeSingle();
  if (catalogueReadStoreMissing(error)) return null;
  if (error) throw new Error(error.message);
  const fresh = freshRead(
    data
      ? {
          nextPage: data.next_page,
          readAt: data.read_at,
          found: data.found,
          added: data.added,
          changed: data.changed,
          skipped: data.skipped,
        }
      : null,
  );
  if (data && !fresh) {
    const { error: dropError } = await client.from('catalogue_reads').delete().eq('dealer_id', dealerId);
    if (dropError && !catalogueReadStoreMissing(dropError)) throw new Error(dropError.message);
  }
  return fresh;
}

async function saveCatalogueRead(client: SupabaseClient, dealerId: string, row: OpenRead) {
  const { error } = await client.from('catalogue_reads').upsert({
    dealer_id: dealerId,
    next_page: row.nextPage,
    read_at: row.readAt,
    found: row.found,
    added: row.added,
    changed: row.changed,
    skipped: row.skipped,
    updated_at: new Date().toISOString(),
  });
  if (catalogueReadStoreMissing(error)) return;
  if (error) throw new Error(error.message);
}

async function clearCatalogueRead(client: SupabaseClient, dealerId: string) {
  const { error } = await client.from('catalogue_reads').delete().eq('dealer_id', dealerId);
  if (catalogueReadStoreMissing(error)) return;
  if (error) throw new Error(error.message);
}

const { results } = await runDirectRefresh(
  dealers,
  (dealer) =>
    refreshShopDirect(dealer, {
      rememberIcon: (d) => rememberIcon(supabase, d),
      budgetMs: DIRECT_BUDGET_MS,
      loadResume: (d) => loadCatalogueRead(supabase, d.id),
      saveResume: (d, row) => saveCatalogueRead(supabase, d.id, row),
      clearResume: (d) => clearCatalogueRead(supabase, d.id),
      syncCatalog: (d, slice) =>
        syncCatalog(supabase, d.id, d.website, MAX_CATALOG_ITEMS, {
          scheduled: true,
          direct: true,
          budgetMs: slice?.budgetMs ?? DIRECT_BUDGET_MS,
          startPage: slice?.startPage,
          readAt: slice?.readAt,
        }),
      recordSync: async (d, sync) => {
        const { error } = await supabase.rpc('record_dealer_sync', {
          p_dealer_id: d.id,
          p_complete: sync.complete,
          p_error: null,
          p_found: sync.found,
          p_added: sync.added,
          p_changed: sync.changed,
          p_retired: sync.retired,
          p_relisted: sync.relisted,
        });
        if (error) console.error('could not record dealer sync', error.message);
      },
      recordSyncFailure: async (d, message) => {
        const { error } = await supabase.rpc('record_dealer_sync', {
          p_dealer_id: d.id,
          p_complete: false,
          p_error: message,
        });
        if (error) console.error('could not record dealer sync failure', error.message);
      },
      queuePublish: (d) => queuePublish(supabase, d.id),
      publishBatch: (d) => publishBatch(supabase, supabase, d.id, MAX_BATCH),
    }),
  {
    concurrency,
    onShop: (shop, elapsedMs) => {
      const lines = formatShop(shop);
      const seconds = (elapsedMs / 1000).toFixed(1);
      lines[0] = `${lines[0]} (${seconds}s)`;
      if (!shop.ok || shop.publishError || shop.pending > 0) console.error(lines.join('\n'));
      else console.log(lines.join('\n'));
      if (!shop.ok || shop.fatal) {
        failed += 1;
        annotation('warning', 'ShopFailed', lines.join(' '));
      } else if (shop.publishError || shop.pending > 0) {
        if (shop.pending > 0) waiting += 1;
        annotation('warning', 'ShopIncomplete', lines.slice(1).join(' '));
      }
      published += Number(shop.published ?? 0);
      retired += Number(shop.retired ?? 0);
    },
  },
);

console.log(
  `\n${results.length} shop(s): ${published} published, ${retired} retired, ${failed} failed, ${waiting} with watches left for the next run.`,
);

const health = await reportHealth(results);

const history = health.includesCurrentRun ? health.history : null;
const exitCode = refreshExitCode(results, history as never);
let finalExit = exitCode;
let purgeStatus: string | null = null;
if (exitCode !== 0) {
  const reason = refreshFailureReason(results, history as never);
  console.error(reason);
  annotation('error', 'RefreshFailed', reason);
}
const canRunPostMaintenance =
  !dealerId &&
  !results.some((shop) => shop.fatal) &&
  results.some((shop) => shop.ok && !shop.skipped);
if (canRunPostMaintenance) {
  const purge = await purgeGuests();
  purgeStatus = purge.detail;
  if (!purge.ok) finalExit = 1;
  const scored = await refreshBrowseScores();
  if (!scored.ok) finalExit = 1;
}

if (!dealerId) {
  await sendReport({
    results,
    health,
    fxStatus,
    purgeStatus,
    exitCode: finalExit,
  });
}

if (finalExit !== 0) Deno.exit(finalExit);

async function refreshFxRates() {
  let parsed;
  try {
    parsed = await fetchFrankfurter();
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    const line = `Exchange rates: ${detail}. Keeping the stored table.`;
    console.error(line);
    return line;
  }
  if (!parsed || parsed.rows.length === 0) {
    const line = 'Exchange rates: Frankfurter did not return rates. Keeping the stored table.';
    console.error(line);
    return line;
  }

  const { error: saveError } = await supabase
    .from('fx_rates')
    .upsert(parsed.rows, { onConflict: 'currency' });
  if (saveError) {
    const line = `Exchange rates: could not store ${parsed.date}: ${saveError.message}`;
    console.error(line);
    return line;
  }

  try {
    const updated = await recomputeListingUsdPrices({
      listPage: async (offset: number, pageSize: number) => {
        const { data, error } = await supabase
          .from('listings')
          .select('id')
          .not('currency', 'is', null)
          .neq('currency', 'USD')
          .order('id')
          .range(offset, offset + pageSize - 1);
        if (error) throw new Error(error.message);
        return (data ?? []).map((row) => String(row.id));
      },
      updateChunk: async (chunk: string[]) => {
        const { error } = await supabase.from('listings').update({ price_usd_cents: null }).in('id', chunk);
        if (error) throw new Error(error.message);
      },
    });
    const line = `Exchange rates: ${parsed.rows.length} currencies from ${parsed.date}, ${updated} listing(s) recomputed.`;
    console.log(line);
    return line;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    const line = `Exchange rates: could not recompute dollar prices: ${detail}`;
    console.error(line);
    return line;
  }
}

async function refreshBrowseScores() {
  try {
    const ids: string[] = [];
    const page = 1000;
    for (let offset = 0; ; offset += page) {
      const { data, error } = await supabase
        .from('listings')
        .select('id')
        .order('id')
        .range(offset, offset + page - 1);
      if (error) throw new Error(error.message);
      const batch = (data ?? []).map((row) => String(row.id));
      ids.push(...batch);
      if (batch.length < page) break;
    }
    const updated = await rescoreInChunks({
      ids,
      updateChunk: async (chunk: string[]) => {
        const { error } = await supabase.from('listings').update({ browse_score: 0 }).in('id', chunk);
        if (error) throw new Error(error.message);
      },
    });
    const line = `Browse scores: rescored ${updated} listing(s).`;
    console.log(line);
    return { ok: true, detail: line };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    const line = `Browse scores: could not rescore: ${detail}`;
    console.error(line);
    annotation(isStatementTimeout(error) ? 'warning' : 'error', 'BrowseScore', line);
    return { ok: isStatementTimeout(error), detail: line };
  }
}

async function purgeGuests() {
  const { data, error } = await supabase.rpc('purge_unclaimed_guest_events');
  if (error) {
    const line = `Guest log: could not purge unclaimed rows: ${error.message}`;
    console.error(line);
    annotation('error', 'GuestPurge', line);
    return { ok: false, detail: line };
  }

  const removed = typeof data === 'number' ? data : 0;
  const line = `Guest log: purged ${removed} unclaimed event(s) older than 180 days.`;
  console.log(line);
  return { ok: true, detail: line };
}

async function insertRuns(rows: ReturnType<typeof refreshRunRow>[]) {
  if (rows.length === 0) return { recorded: true, missing: false, detail: null };
  const { error } = await supabase.from('refresh_runs').insert(rows);
  if (!error) return { recorded: true, missing: false, detail: null };
  return {
    recorded: false,
    missing: isSchemaMiss(error, 404),
    detail: error.message,
  };
}

async function fetchRuns(dealerIds: string[]) {
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const rows: Array<Record<string, unknown>> = [];
  const page = 1000;
  for (let offset = 0; ; offset += page) {
    const { data, error } = await supabase
      .from('refresh_runs')
      .select('dealer_id, finished_at, ok, skipped, added, changed, published, error')
      .in('dealer_id', dealerIds)
      .gte('finished_at', since)
      .order('finished_at', { ascending: false })
      .range(offset, offset + page - 1);
    if (error) return { ok: false, missing: isSchemaMiss(error, 404), rows, detail: error.message };
    const batch = Array.isArray(data) ? data : [];
    rows.push(...batch);
    if (batch.length < page) return { ok: true, missing: false, rows, detail: null };
  }
}

function runsByDealer(rows: Array<Record<string, unknown>>) {
  const map = new Map<string, Array<Record<string, unknown>>>();
  for (const row of rows) {
    const id = String(row.dealer_id);
    const list = map.get(id) ?? [];
    list.push(row);
    map.set(id, list);
  }
  return map;
}

async function fetchPhotoGaps() {
  const { data, error } = await supabase.rpc('catalogue_photo_gaps');
  if (error) {
    return {
      ok: false,
      missing: isSchemaMiss(error, 404),
      rows: [],
      detail: error.message,
    };
  }
  return {
    ok: true,
    missing: false,
    rows: Array.isArray(data) ? data : [],
    detail: null,
  };
}

async function reportHealth(shopResults: typeof results) {
  const notes: string[] = [];
  const rows = shopResults.map(refreshRunRow);
  const saved = await insertRuns(rows);
  let history = new Map<string, Array<Record<string, unknown>>>();

  if (!saved.recorded && saved.missing) {
    notes.push(
      'Refresh history is not on this database yet. Apply the new migrations with npm run db:push (after a dump) so the next nights can see a quiet streak. Today’s lines above are still the run.',
    );
  } else if (!saved.recorded) {
    notes.push(`Could not record refresh history (${saved.detail}).`);
    annotation('warning', 'RefreshHistory', saved.detail ?? 'Could not record refresh history.');
  } else if (shopResults.length > 0) {
    const loaded = await fetchRuns(shopResults.map((shop) => shop.dealerId));
    if (loaded.ok) history = runsByDealer(loaded.rows);
    else {
      notes.push(`Could not read refresh history (${loaded.detail ?? 'request failed'}).`);
      annotation('warning', 'RefreshHistory', loaded.detail ?? 'Could not read refresh history.');
    }
  }

  const photos = new Map<string, Record<string, unknown>>();
  const gaps = await fetchPhotoGaps();
  if (gaps.ok) {
    for (const row of gaps.rows) photos.set(row.dealer_id, row);
  } else if (gaps.missing) {
    notes.push('Photo gap check is not on this database yet. It arrives with the same migration.');
  } else {
    notes.push(`Could not read photo gaps (${gaps.detail ?? 'request failed'}).`);
    annotation('warning', 'PhotoGaps', gaps.detail ?? 'Could not read photo gaps.');
  }

  const flagsByDealer = new Map<string, ReturnType<typeof shopFlags>>();
  const entries = shopResults.map((shop) => {
    const recorded = saved.recorded ? (history.get(shop.dealerId) ?? []) : [refreshRunRow(shop)];
    const flags = shopFlags(shop, recorded, gaps.ok ? (photos.get(shop.dealerId) ?? null) : null);
    flagsByDealer.set(shop.dealerId, flags);
    return {
      label: shop.website ?? shop.dealerId,
      flags,
    };
  });

  const report = healthReport(entries, notes);
  console.log(`\n${report.text}`);
  stepSummary(`### Shop health\n\n\`\`\`\n${report.text}\n\`\`\`\n`);
  for (const warning of report.warnings) annotation('warning', warning.title, warning.message);
  return {
    history,
    includesCurrentRun: saved.recorded,
    photos,
    flagsByDealer,
    notes,
  };
}

function githubRunUrl() {
  const server = Deno.env.get('GITHUB_SERVER_URL');
  const repo = Deno.env.get('GITHUB_REPOSITORY');
  const id = Deno.env.get('GITHUB_RUN_ID');
  if (!server || !repo || !id) return null;
  return `${server}/${repo}/actions/runs/${id}`;
}

async function sendReport(options: {
  results: typeof results;
  health: Awaited<ReturnType<typeof reportHealth>>;
  fxStatus: string | null;
  purgeStatus: string | null;
  exitCode: number;
}) {
  const apiKey = Deno.env.get('RESEND_API_KEY');
  const to = Deno.env.get('REFRESH_REPORT_TO');
  if (!apiKey || !to) return;

  const from = Deno.env.get('REFRESH_REPORT_FROM') || 'Graham <reports@graham.watch>';
  const email = buildRefreshEmail({
    results: options.results,
    history: options.health.history,
    includesCurrentRun: options.health.includesCurrentRun,
    photos: options.health.photos,
    flagsByDealer: options.health.flagsByDealer,
    notes: options.health.notes,
    fxStatus: options.fxStatus,
    purgeStatus: options.purgeStatus,
    exitCode: options.exitCode,
    runUrl: githubRunUrl(),
  } as Parameters<typeof buildRefreshEmail>[0]);

  try {
    await sendRefreshEmail({ apiKey, from, to, ...email });
    console.log(`Refresh report emailed to ${to}.`);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.error(`Refresh report email failed: ${detail}`);
    annotation('warning', 'RefreshReportEmail', detail);
  }
}
