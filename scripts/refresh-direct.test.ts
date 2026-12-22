import { assertEquals } from 'jsr:@std/assert@1';

import type { SyncResult } from '../supabase/functions/import-listings/catalog.ts';
import { ExtractorUnavailable } from '../supabase/functions/import-listings/extract.ts';
import type { OpenRead } from '../supabase/functions/import-listings/resume.ts';
import {
  DEFAULT_CONCURRENCY,
  MAX_CONCURRENCY,
  parseConcurrency,
  refreshShopDirect,
  runDirectRefresh,
  shopsToRefresh,
  type ApprovedDealer,
  type DirectShopDeps,
} from './refresh-direct-core.ts';

const dealer = (n: number): ApprovedDealer => ({
  id: `dealer-${n}`,
  name: `Shop ${n}`,
  website: `https://shop-${n}.example`,
  logo_url: null,
});

function baseDeps(overrides: Partial<DirectShopDeps> = {}): DirectShopDeps {
  return {
    rememberIcon: async () => {},
    syncCatalog: async () => ({
      provider: 'shopify',
      found: 10,
      added: 2,
      changed: 1,
      adopted: 0,
      retired: 1,
      relisted: 0,
      forSale: 9,
      held: 0,
      skipped: 3,
      complete: true,
    }),
    recordSync: async () => {},
    recordSyncFailure: async () => {},
    queuePublish: async () => {},
    publishBatch: async () => ({ processed: 0, published: 0, skipped: 0, failed: 0, pending: 0 }),
    ...overrides,
  };
}

function sliceResult(over: Partial<SyncResult> = {}): SyncResult {
  return {
    provider: 'eccube',
    found: 1,
    added: 1,
    changed: 0,
    adopted: 0,
    retired: 0,
    relisted: 0,
    forSale: 1,
    held: 0,
    skipped: 0,
    complete: false,
    nextPage: 2,
    ...over,
  };
}

Deno.test('a FIREKIDS-sized read that stops inside the budget resumes on the next run', async () => {
  const store: { cursor: OpenRead | null; recorded: SyncResult | null; published: number } = {
    cursor: null,
    recorded: null,
    published: 0,
  };
  const seen: Array<{ startPage?: number; readAt?: string }> = [];
  const syncCatalog = async (_dealer: ApprovedDealer, slice?: { startPage?: number; readAt?: string }) => {
    seen.push({ startPage: slice?.startPage, readAt: slice?.readAt });
    if (slice?.startPage == null) return sliceResult({ found: 40, added: 40, nextPage: 79 });
    return sliceResult({ found: 12, added: 12, retired: 2, complete: true, nextPage: undefined });
  };
  const resumeDeps = {
    syncCatalog,
    loadResume: async () => store.cursor,
    saveResume: async (_dealer: ApprovedDealer, row: OpenRead) => {
      store.cursor = row;
    },
    clearResume: async () => {
      store.cursor = null;
    },
    recordSync: async (_dealer: ApprovedDealer, sync: SyncResult) => {
      store.recorded = sync;
    },
    queuePublish: async () => {
      store.published += 1;
    },
  };
  const first = await refreshShopDirect(dealer(1), baseDeps({ ...resumeDeps, budgetMs: -1 }));
  assertEquals(first.ok, true);
  assertEquals(first.complete, false);
  assertEquals(first.resumePage, 79);
  assertEquals(first.retired, 0);
  assertEquals(store.published, 1);
  assertEquals(store.recorded, null);
  assertEquals(store.cursor?.nextPage, 79);
  assertEquals(store.cursor?.found, 40);
  const stamp = store.cursor?.readAt;
  const second = await refreshShopDirect(dealer(1), baseDeps({ ...resumeDeps, budgetMs: 60_000 }));
  assertEquals(second.complete, true);
  assertEquals(second.resumePage, undefined);
  assertEquals(second.found, 52);
  assertEquals(second.retired, 2);
  assertEquals(store.published, 2);
  assertEquals(store.recorded?.found, 52);
  assertEquals(store.recorded?.retired, 2);
  assertEquals(store.recorded?.complete, true);
  assertEquals(store.cursor, null);
  assertEquals(seen[0]?.startPage, undefined);
  assertEquals(seen[1]?.startPage, 79);
  assertEquals(seen[1]?.readAt, stamp);
});

Deno.test('a slice that cannot open the next page stops instead of spinning', async () => {
  let calls = 0;
  const result = await refreshShopDirect(
    dealer(1),
    baseDeps({
      budgetMs: 60_000,
      syncCatalog: async (_dealer, slice) => {
        calls += 1;
        return sliceResult({ nextPage: slice?.startPage ?? 2, found: calls === 1 ? 1 : 0, added: calls === 1 ? 1 : 0 });
      },
    }),
  );
  assertEquals(calls, 2);
  assertEquals(result.complete, false);
  assertEquals(result.resumePage, 2);
  assertEquals(result.retired, 0);
});

Deno.test('parseConcurrency falls back to default and clamps to ceiling', () => {
  assertEquals(parseConcurrency(undefined), DEFAULT_CONCURRENCY);
  assertEquals(parseConcurrency('0'), DEFAULT_CONCURRENCY);
  assertEquals(parseConcurrency('abc'), DEFAULT_CONCURRENCY);
  assertEquals(parseConcurrency('4'), 4);
  assertEquals(parseConcurrency('99'), MAX_CONCURRENCY);
});

Deno.test('fallback schedule re-reads only shops without a recent success', () => {
  const dealers = [dealer(1), dealer(2), dealer(3)];
  const ok = new Set(['dealer-1', 'dealer-3']);
  assertEquals(
    shopsToRefresh({ eventName: 'schedule', force: false, dealers, okDealerIds: ok }).map((d) => d.id),
    ['dealer-2'],
  );
  assertEquals(
    shopsToRefresh({ eventName: 'schedule', force: true, dealers, okDealerIds: ok }).length,
    3,
  );
  assertEquals(
    shopsToRefresh({ eventName: 'workflow_dispatch', force: false, dealers, okDealerIds: ok }).length,
    3,
  );
  assertEquals(
    shopsToRefresh({ eventName: 'schedule', force: false, dealers, okDealerIds: new Set() }).length,
    3,
  );
});

Deno.test('refreshShopDirect syncs in one pass and drains publish batches', async () => {
  let batches = 0;
  let recorded = false;
  const result = await refreshShopDirect(
    dealer(1),
    baseDeps({
      recordSync: async () => {
        recorded = true;
      },
      publishBatch: async () => {
        batches += 1;
        return batches === 1
          ? { processed: 8, published: 6, skipped: 2, failed: 0, pending: 3 }
          : { processed: 3, published: 3, skipped: 0, failed: 0, pending: 0 };
      },
    }),
  );
  assertEquals(result.ok, true);
  assertEquals(recorded, true);
  assertEquals(batches, 2);
  assertEquals(result.published, 9);
  assertEquals(result.listingsSkipped, 5);
  assertEquals(result.pending, 0);
});

Deno.test('an unreachable feed leaves the previous catalogue and does not retire listings', async () => {
  let recorded = false;
  let failure = '';
  const result = await refreshShopDirect(
    dealer(1),
    baseDeps({
      syncCatalog: async () => {
        throw new Error('The product feed did not answer, so this catalogue was not read.');
      },
      recordSync: async () => {
        recorded = true;
      },
      recordSyncFailure: async (_d, msg) => {
        failure = msg;
      },
    }),
  );
  assertEquals(result.ok, false);
  assertEquals(result.retired, 0);
  assertEquals(result.complete, false);
  assertEquals(recorded, false);
  assertEquals(failure, 'The product feed did not answer, so this catalogue was not read.');
});

Deno.test('refreshShopDirect marks config-level ExtractorUnavailable as fatal', async () => {
  let failureRecorded = '';
  const result = await refreshShopDirect(
    dealer(1),
    baseDeps({
      syncCatalog: async () => {
        throw new ExtractorUnavailable('OPENAI_API_KEY is missing', { config: true });
      },
      recordSyncFailure: async (_d, msg) => {
        failureRecorded = msg;
      },
    }),
  );
  assertEquals(result.ok, false);
  assertEquals(result.fatal, true);
  assertEquals(failureRecorded, 'OPENAI_API_KEY is missing');
});

Deno.test('a leftover budget shorter than the request pause does not start another catalogue slice', async () => {
  let calls = 0;
  const result = await refreshShopDirect(
    dealer(1),
    baseDeps({
      budgetMs: 1_500,
      syncCatalog: async () => {
        calls += 1;
        await new Promise((resolve) => setTimeout(resolve, 700));
        return sliceResult({ nextPage: 21, found: 20, added: 20 });
      },
    }),
  );
  assertEquals(calls, 1);
  assertEquals(result.ok, true);
  assertEquals(result.complete, false);
  assertEquals(result.resumePage, 21);
});

Deno.test('runDirectRefresh runs dealers concurrently up to limit and preserves order', async () => {
  let active = 0;
  let peak = 0;
  const streamed: string[] = [];
  const dealers = [dealer(1), dealer(2), dealer(3), dealer(4), dealer(5)];
  const { results, exitCode } = await runDirectRefresh(
    dealers,
    async (d) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 15));
      active -= 1;
      return refreshShopDirect(d, baseDeps());
    },
    {
      concurrency: 3,
      onShop: (shop) => streamed.push(shop.dealerId),
    },
  );
  assertEquals(exitCode, 0);
  assertEquals(peak, 3);
  assertEquals(results.map((r) => r.dealerId), ['dealer-1', 'dealer-2', 'dealer-3', 'dealer-4', 'dealer-5']);
  assertEquals(streamed.length, 5);
});
