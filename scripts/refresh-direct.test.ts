import { assertEquals } from 'jsr:@std/assert@1';

import { ExtractorUnavailable } from '../supabase/functions/import-listings/extract.ts';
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
