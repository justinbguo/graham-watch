import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  filterBatchRows,
  groupRefreshBatches,
  parseShopRefreshDetail,
  rowReasonSummary,
  rowStatus,
  type RefreshRunRow,
} from './refreshesModel.ts';

function runRow(overrides: Partial<RefreshRunRow> = {}): RefreshRunRow {
  return {
    id: 'run-1',
    dealer_id: 'd-1',
    dealer_name: 'Alpha Watches',
    dealer_website: 'https://alpha.example',
    dealer_permission: 'approved',
    finished_at: '2026-12-11T06:10:00Z',
    ok: true,
    skipped: false,
    fatal: false,
    error: null,
    found: 42,
    changed: 1,
    added: 2,
    retired: 0,
    relisted: 0,
    published: 2,
    skipped_listings: 0,
    pending: 0,
    complete: true,
    http_status: 200,
    ...overrides,
  };
}

test('groupRefreshBatches splits runs across the 90-minute gap and orders failures first', () => {
  const batches = groupRefreshBatches([
    runRow({ id: 'r1', dealer_name: 'Bravo', finished_at: '2026-12-11T06:00:00Z', ok: true }),
    runRow({
      id: 'r2',
      dealer_name: 'Zulu',
      finished_at: '2026-12-11T06:15:00Z',
      ok: false,
      error: 'robots.txt returned 429',
      http_status: 429,
      found: 0,
      added: 0,
      changed: 0,
      published: 0,
    }),
    runRow({
      id: 'r3',
      dealer_name: 'Alpha',
      finished_at: '2026-12-10T06:05:00Z',
      ok: true,
      found: 0,
      added: 0,
      changed: 0,
      published: 0,
    }),
  ]);

  assert.equal(batches.length, 2);
  assert.equal(batches[0]?.status, 'partial');
  assert.equal(batches[0]?.durationMs, 15 * 60 * 1000);
  assert.equal(batches[0]?.totals.ok, 1);
  assert.equal(batches[0]?.totals.failed, 1);
  assert.deepEqual(
    batches[0]?.rows.map((row) => row.dealer_name),
    ['Zulu', 'Bravo'],
  );
  assert.equal(batches[1]?.status, 'ok');
  assert.equal(batches[1]?.totals.empty, 1);
});

test('filterBatchRows filters by failure, empty, incomplete, and search query', () => {
  const rows = [
    runRow({ id: '1', dealer_name: 'Failed Shop', ok: false, error: 'HTTP 403 forbidden', found: 0 }),
    runRow({ id: '2', dealer_name: 'Empty Shop', ok: true, found: 0, added: 0, changed: 0, published: 0 }),
    runRow({ id: '3', dealer_name: 'Partial Shop', ok: true, found: 10, complete: false }),
    runRow({ id: '4', dealer_name: 'Clean Shop', ok: true, found: 20, added: 3, published: 3 }),
  ];

  assert.deepEqual(
    filterBatchRows(rows, 'failed', '').map((row) => row.id),
    ['1'],
  );
  assert.deepEqual(
    filterBatchRows(rows, 'empty', '').map((row) => row.id),
    ['2'],
  );
  assert.deepEqual(
    filterBatchRows(rows, 'incomplete', '').map((row) => row.id),
    ['3'],
  );
  assert.deepEqual(
    filterBatchRows(rows, 'all', '403').map((row) => row.id),
    ['1'],
  );
  assert.match(rowReasonSummary(rows[0]!), /HTTP 200 — HTTP 403 forbidden/);
  assert.equal(rowStatus(rows[0]!), 'stale');
  assert.equal(
    rowStatus(runRow({ ok: false, complete: false, error: 'The product feed did not answer, so this catalogue was not read.' })),
    'stale',
  );
  assert.equal(rowStatus(runRow({ ok: false, complete: false, error: null })), 'incomplete');
  assert.equal(rowStatus(runRow({ ok: false, fatal: true })), 'failed');
});

test('parseShopRefreshDetail extracts holds, inventory, runs, and item errors', () => {
  const detail = parseShopRefreshDetail({
    dealer: {
      id: 'd-1',
      name: 'SELECT',
      website: 'https://select-watch.tokyo',
      permission: 'approved',
      baselined_at: '2026-12-01T00:00:00Z',
      last_synced_at: '2026-12-11T06:00:00Z',
      last_sync_complete: true,
      last_sync_error: null,
    },
    runs: [
      {
        id: 'r-1',
        finished_at: '2026-12-11T06:00:00Z',
        ok: true,
        skipped: false,
        fatal: false,
        found: 0,
        published: 0,
        complete: true,
      },
    ],
    inventory: {
      published_live: 0,
      missing_photos: 0,
      source_live: 26,
      source_queued: 0,
      source_failed: 1,
      holds: [{ reason: 'baseline', live: 26, total: 26 }],
    },
    item_errors: [
      {
        id: 'si-1',
        title: 'Omega Seamaster',
        source_url: 'https://select-watch.tokyo/p100.html',
        error: 'missing price',
        available: true,
        last_seen_at: '2026-12-11T06:00:00Z',
      },
    ],
  });

  assert.equal(detail.dealer.name, 'SELECT');
  assert.equal(detail.inventory.holds[0]?.reason, 'baseline');
  assert.equal(detail.inventory.holds[0]?.live, 26);
  assert.equal(detail.itemErrors[0]?.title, 'Omega Seamaster');
  assert.equal(detail.runs.length, 1);
});
