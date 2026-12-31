/**
 * Keep every approved shop current: re-read the catalogue, retire what sold,
 * auto-publish what is new or changed.
 *
 *   npm run refresh                 every approved shop
 *   npm run refresh -- <dealer-id>  one shop
 *
 * Each shop is its own request to import-listings, and publishing is a
 * second request of two watches at a time. An edge isolate has two seconds
 * of CPU; doing every shop in one request is what died with HTTP 546
 * ("CPU Time exceeded") on 23 Oct 2026. Watches still queued when this
 * process stops are in `source_items` and the next run continues them.
 *
 * A revoked shop is not in the list (`permission` is not `approved`). A
 * paused shop is not either: pause is a permission, not a second flag, so
 * the same filter skips it.
 *
 * After a full run that exits 0, unclaimed guest rows older than 180 days
 * are purged. A one-shop run does not purge.
 *
 * Exits 0 when every shop finished or was skipped, a plain gateway 503 is the
 * only shop failure, and the purge succeeded. The loop still attempts every
 * shop after a failure. A plain gateway 503 is a warning. Exits 1 when any
 * other shop failed, the request itself
 * failed (missing secret, rejected cron secret, OpenAI key), every shop
 * failed, or the purge failed. A statement timeout on one shop is a warning.
 * An empty catalogue, missing photos, or a week
 * with nothing new does not change the exit code.
 */

import { appendFileSync, readFileSync } from 'node:fs';

import { OPERATOR_HOSTED, parseEnvFile } from './_env.mjs';
import { config, describeTarget, request, serviceKey } from './_supabase.mjs';
import { fetchFrankfurter } from './fx-rates.mjs';
import { buildRefreshEmail, sendRefreshEmail } from './refresh-email.mjs';
import {
  healthReport,
  isSchemaMiss,
  refreshRunRow,
  shopFlags,
} from './refresh-health.mjs';
import { formatShop, refreshExitCode, refreshFailureReason, runRefresh } from './refresh-run.mjs';
import { isStatementTimeout, rescoreInChunks } from './browse-rescore.mjs';
import { recomputeListingUsdPrices } from './fx-recompute.mjs';

function cronSecret() {
  if (process.env.GRAHAM_CRON_SECRET) return process.env.GRAHAM_CRON_SECRET;

  const hosted = parseEnvFile(OPERATOR_HOSTED);
  if (hosted.GRAHAM_CRON_SECRET) return hosted.GRAHAM_CRON_SECRET;

  try {
    const raw = readFileSync('supabase/functions/.env', 'utf8');
    const match = raw.match(/^\s*GRAHAM_CRON_SECRET\s*=\s*(.*)$/m);
    if (match) return match[1].trim().replace(/^["']|["']$/g, '');
  } catch {
    // optional
  }

  return null;
}

const secret = cronSecret();
if (!secret) {
  console.error(
    'GRAHAM_CRON_SECRET is not set. Add it to scripts/.env.operator.local (hosted) or supabase/functions/.env (local).'
  );
  process.exit(1);
}

const key = serviceKey();
const { url, anonKey } = config();
const dealerId = process.argv.slice(2).find((arg) => !arg.startsWith('-')) ?? null;

if (dealerId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(dealerId)) {
  console.error('That dealer id is not a UUID.');
  process.exit(1);
}

console.log(describeTarget());

const fxStatus = dealerId ? null : await refreshFxRates();

function annotation(level, title, message) {
  if (process.env.GITHUB_ACTIONS !== 'true') return;
  const encoded = String(message)
    .replaceAll('%', '%25')
    .replaceAll('\r', '%0D')
    .replaceAll('\n', '%0A');
  console.error(`::${level} title=${title}::${encoded}`);
}

const params = new URLSearchParams({
  select: 'id,name,website',
  permission: 'eq.approved',
  website: 'not.is.null',
  order: 'name.asc',
});
if (dealerId) params.set('id', `eq.${dealerId}`);

const listed = await request(`/rest/v1/dealers?${params}`, { token: key });
if (!listed.ok) {
  const detail = listed.body?.message ?? listed.body?.error ?? JSON.stringify(listed.body);
  console.error(`Could not list shops (${listed.status}): ${detail}`);
  annotation('error', 'RefreshFailed', detail);
  process.exit(1);
}

const dealers = Array.isArray(listed.body) ? listed.body : [];
if (dealerId && dealers.length === 0) {
  console.error('No approved shop with that id.');
  process.exit(1);
}

// Shorter than the platform's 150s idle timeout, so a hung isolate becomes
// a shop error here instead of a client that waits forever.
const CALL_TIMEOUT_MS = 140_000;

async function invoke(body) {
  try {
    const response = await fetch(`${url}/functions/v1/import-listings`, {
      method: 'POST',
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        'x-graham-cron-secret': secret,
      },
      body: JSON.stringify({ action: 'scheduled-refresh', ...body }),
      signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
    });
    const text = await response.text();
    let parsed = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = text;
    }
    return { ok: response.ok, status: response.status, body: parsed };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      body: { error: error instanceof Error ? error.message : 'The function did not answer.' },
    };
  }
}

let published = 0;
let retired = 0;
let failed = 0;
let waiting = 0;
const { results } = await runRefresh(dealers, invoke, undefined, (shop, elapsedMs) => {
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
});

console.log(
  `\n${results.length} shop(s): ${published} published, ${retired} retired, ${failed} failed, ${waiting} with watches left for the next run.`
);

const health = await reportHealth(results);

const exitCode = refreshExitCode(results, health.includesCurrentRun ? health.history : null);
let finalExit = exitCode;
let purgeStatus = null;
if (exitCode !== 0) {
  const reason = refreshFailureReason(results, health.includesCurrentRun ? health.history : null);
  console.error(reason);
  annotation('error', 'RefreshFailed', reason);
} else if (!dealerId) {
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

if (finalExit !== 0) process.exit(finalExit);

async function refreshFxRates() {
  let parsed;
  try {
    parsed = await fetchFrankfurter();
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.error(`Exchange rates: ${detail}. Keeping the stored table.`);
    return `failed (${detail}); kept stored table`;
  }
  if (!parsed || parsed.rows.length === 0) {
    console.error('Exchange rates: Frankfurter did not return rates. Keeping the stored table.');
    return 'no rates returned; kept stored table';
  }

  let saved;
  try {
    saved = await request('/rest/v1/fx_rates?on_conflict=currency', {
      token: key,
      method: 'POST',
      prefer: 'resolution=merge-duplicates',
      body: parsed.rows,
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.error(`Exchange rates: could not store ${parsed.date}: ${detail}`);
    return `store failed (${detail})`;
  }
  if (!saved.ok) {
    const detail = saved.body?.message ?? saved.body?.error ?? JSON.stringify(saved.body);
    console.error(`Exchange rates: could not store ${parsed.date} (${saved.status}): ${detail}`);
    return `store failed (HTTP ${saved.status})`;
  }

  let updated;
  try {
    updated = await recomputeListingUsdPrices({
      listPage: async (offset, pageSize) => {
        const response = await request(
          `/rest/v1/listings?select=id&currency=neq.USD&currency=not.is.null&order=id&offset=${offset}&limit=${pageSize}`,
          { token: key },
        );
        if (!response.ok) {
          const detail = response.body?.message ?? response.body?.error ?? JSON.stringify(response.body);
          throw new Error(detail);
        }
        return Array.isArray(response.body) ? response.body.map((row) => String(row.id)) : [];
      },
      updateChunk: async (chunk) => {
        const response = await request(`/rest/v1/listings?id=in.(${chunk.join(',')})`, {
          token: key,
          method: 'PATCH',
          prefer: 'return=minimal',
          body: { price_usd_cents: null },
        });
        if (!response.ok) {
          const detail = response.body?.message ?? response.body?.error ?? JSON.stringify(response.body);
          throw new Error(detail);
        }
      },
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.error(`Exchange rates: could not recompute dollar prices: ${detail}`);
    return `recompute failed (${detail})`;
  }

  const summary = `${parsed.rows.length} currencies from ${parsed.date}, ${updated} listing(s) recomputed`;
  console.log(`Exchange rates: ${summary}.`);
  return summary;
}

async function refreshBrowseScores() {
  try {
    const ids = [];
    const page = 1000;
    for (let offset = 0; ; offset += page) {
      const response = await request(`/rest/v1/listings?select=id&order=id&offset=${offset}&limit=${page}`, {
        token: key,
      });
      if (!response.ok) {
        const detail = response.body?.message ?? response.body?.error ?? JSON.stringify(response.body);
        throw new Error(detail);
      }
      const batch = Array.isArray(response.body) ? response.body.map((row) => String(row.id)) : [];
      ids.push(...batch);
      if (batch.length < page) break;
    }
    const updated = await rescoreInChunks({
      ids,
      updateChunk: async (chunk) => {
        const response = await request(`/rest/v1/listings?id=in.(${chunk.join(',')})`, {
          token: key,
          method: 'PATCH',
          prefer: 'return=minimal',
          body: { browse_score: 0 },
        });
        if (!response.ok) {
          const detail = response.body?.message ?? response.body?.error ?? JSON.stringify(response.body);
          throw new Error(detail);
        }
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
  let response;
  try {
    response = await request('/rest/v1/rpc/purge_unclaimed_guest_events', {
      token: key,
      method: 'POST',
      body: {},
    });
  } catch (error) {
    response = { ok: false, status: 0, body: { message: error instanceof Error ? error.message : String(error) } };
  }

  if (!response.ok) {
    const detail = response.body?.message ?? response.body?.error ?? JSON.stringify(response.body);
    const line = `Guest log: could not purge unclaimed rows (${response.status}): ${detail}`;
    console.error(line);
    annotation('error', 'GuestPurge', line);
    return { ok: false, detail: `failed (${response.status}): ${detail}` };
  }

  const removed = typeof response.body === 'number' ? response.body : 0;
  console.log(`Guest log: purged ${removed} unclaimed event(s) older than 180 days.`);
  return { ok: true, detail: `purged ${removed} unclaimed event(s)` };
}

function stepSummary(markdown) {
  if (!process.env.GITHUB_STEP_SUMMARY) return;
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
}

async function insertRuns(rows) {
  if (rows.length === 0) return { recorded: true, missing: false, detail: null };
  const response = await request('/rest/v1/refresh_runs', {
    token: key,
    method: 'POST',
    body: rows,
    prefer: 'return=minimal',
  });
  if (response.ok) return { recorded: true, missing: false, detail: null };
  const detail = response.body?.message ?? response.body?.error ?? JSON.stringify(response.body);
  return {
    recorded: false,
    missing: isSchemaMiss(response.body, response.status),
    detail,
  };
}

async function fetchRuns(dealerIds) {
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const rows = [];
  const page = 1000;
  const filter = `dealer_id=in.(${dealerIds.join(',')})`;
  for (let offset = 0; ; offset += page) {
    const response = await request(
      `/rest/v1/refresh_runs?select=dealer_id,finished_at,ok,skipped,found,added,changed,published,error&${filter}&finished_at=gte.${encodeURIComponent(since)}&order=finished_at.desc&limit=${page}&offset=${offset}`,
      { token: key }
    );
    if (!response.ok) return { ok: false, missing: isSchemaMiss(response.body, response.status), rows, detail: response.body?.message };
    const batch = Array.isArray(response.body) ? response.body : [];
    rows.push(...batch);
    if (batch.length < page) return { ok: true, missing: false, rows, detail: null };
  }
}

function runsByDealer(rows) {
  const map = new Map();
  for (const row of rows) {
    const list = map.get(row.dealer_id) ?? [];
    list.push(row);
    map.set(row.dealer_id, list);
  }
  return map;
}

async function fetchPhotoGaps() {
  const response = await request('/rest/v1/rpc/catalogue_photo_gaps', {
    token: key,
    method: 'POST',
    body: {},
  });
  if (!response.ok) {
    return {
      ok: false,
      missing: isSchemaMiss(response.body, response.status),
      rows: [],
      detail: response.body?.message ?? response.body?.error ?? null,
    };
  }
  return {
    ok: true,
    missing: false,
    rows: Array.isArray(response.body) ? response.body : [],
    detail: null,
  };
}

async function reportHealth(results) {
  const notes = [];
  const rows = results.map(refreshRunRow);
  const saved = await insertRuns(rows);
  let history = new Map();

  if (!saved.recorded && saved.missing) {
    notes.push(
      'Refresh history is not on this database yet. Apply the new migrations with npm run db:push (after a dump) so the next nights can see a quiet streak. Today’s lines above are still the run.'
    );
  } else if (!saved.recorded) {
    notes.push(`Could not record refresh history (${saved.detail}).`);
    annotation('warning', 'RefreshHistory', saved.detail ?? 'Could not record refresh history.');
  } else if (results.length > 0) {
    const loaded = await fetchRuns(results.map((shop) => shop.dealerId));
    if (loaded.ok) history = runsByDealer(loaded.rows);
    else {
      notes.push(`Could not read refresh history (${loaded.detail ?? 'request failed'}).`);
      annotation('warning', 'RefreshHistory', loaded.detail ?? 'Could not read refresh history.');
    }
  }

  const photos = new Map();
  const gaps = await fetchPhotoGaps();
  if (gaps.ok) {
    for (const row of gaps.rows) photos.set(row.dealer_id, row);
  } else if (gaps.missing) {
    notes.push('Photo gap check is not on this database yet. It arrives with the same migration.');
  } else {
    notes.push(`Could not read photo gaps (${gaps.detail ?? 'request failed'}).`);
    annotation('warning', 'PhotoGaps', gaps.detail ?? 'Could not read photo gaps.');
  }

  const flagsByDealer = new Map();
  const entries = results.map((shop) => {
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
  const { GITHUB_SERVER_URL, GITHUB_REPOSITORY, GITHUB_RUN_ID } = process.env;
  if (!GITHUB_SERVER_URL || !GITHUB_REPOSITORY || !GITHUB_RUN_ID) return null;
  return `${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}`;
}

async function sendReport({ results, health, fxStatus, purgeStatus, exitCode }) {
  const apiKey = process.env.RESEND_API_KEY;
  const to = process.env.REFRESH_REPORT_TO;
  if (!apiKey || !to) return;

  const from = process.env.REFRESH_REPORT_FROM || 'Graham <reports@graham.watch>';
  const email = buildRefreshEmail({
    results,
    history: health.history,
    includesCurrentRun: health.includesCurrentRun,
    photos: health.photos,
    flagsByDealer: health.flagsByDealer,
    notes: health.notes,
    fxStatus,
    purgeStatus,
    exitCode,
    runUrl: githubRunUrl(),
  });

  try {
    await sendRefreshEmail({ apiKey, from, to, ...email });
    console.log(`Refresh report emailed to ${to}.`);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.error(`Refresh report email failed: ${detail}`);
    annotation('warning', 'RefreshReportEmail', detail);
  }
}
