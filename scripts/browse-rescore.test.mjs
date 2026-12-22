import assert from 'node:assert/strict';
import test from 'node:test';

import { isStatementTimeout, rescoreInChunks } from './browse-rescore.mjs';

test('a statement timeout is recognized from the Postgres message', () => {
  assert.equal(isStatementTimeout('canceling statement due to statement timeout'), true);
  assert.equal(isStatementTimeout({ message: 'canceling statement due to statement timeout' }), true);
  assert.equal(isStatementTimeout('permission denied'), false);
});

test('a timed-out chunk is split until the rescore finishes', async () => {
  const seen = [];
  const updated = await rescoreInChunks({
    ids: ['a', 'b', 'c', 'd'],
    chunkSize: 4,
    updateChunk: async (chunk) => {
      seen.push(chunk.join(''));
      if (chunk.length > 2) {
        const error = new Error('canceling statement due to statement timeout');
        throw error;
      }
    },
  });
  assert.equal(updated, 4);
  assert.deepEqual(seen, ['abcd', 'ab', 'cd']);
});

test('a timeout that survives a single-row retry still surfaces', async () => {
  await assert.rejects(
    () =>
      rescoreInChunks({
        ids: ['a'],
        chunkSize: 1,
        updateChunk: async () => {
          throw new Error('canceling statement due to statement timeout');
        },
      }),
    /statement timeout/,
  );
});
