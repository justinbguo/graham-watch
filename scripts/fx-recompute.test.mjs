import assert from 'node:assert/strict';
import test from 'node:test';

import { recomputeListingUsdPrices } from './fx-recompute.mjs';

test('non-USD listing ids are paged and rewritten in timeout-safe chunks', async () => {
  const pages = [
    Array.from({ length: 1000 }, (_, i) => `id-${i}`),
    ['id-1000', 'id-1001'],
  ];
  const seen = [];
  const updated = await recomputeListingUsdPrices({
    listPage: async (offset) => {
      if (offset === 0) return pages[0];
      if (offset === 1000) return pages[1];
      return [];
    },
    updateChunk: async (chunk) => {
      seen.push(chunk.length);
      if (chunk.length > 40) {
        throw new Error('canceling statement due to statement timeout');
      }
    },
  });
  assert.equal(updated, 1002);
  assert.equal(seen[0], 40);
  assert.ok(seen.every((size) => size <= 40));
  assert.equal(seen.reduce((sum, size) => sum + size, 0), 1002);
});

test('a timeout that survives a single listing still surfaces', async () => {
  await assert.rejects(
    () =>
      recomputeListingUsdPrices({
        listPage: async () => ['only'],
        updateChunk: async () => {
          throw new Error('canceling statement due to statement timeout');
        },
      }),
    /statement timeout/,
  );
});
