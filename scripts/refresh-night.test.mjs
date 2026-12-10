import assert from 'node:assert/strict';
import test from 'node:test';

import { catalogueClaimDecision } from './refresh-night.mjs';

test('a claimed night tells the refresh to run', () => {
  assert.deepEqual(
    catalogueClaimDecision({ run: true, pacific_night: '2026-12-10', reason: 'claimed' }),
    { action: 'run', pacificNight: '2026-12-10', reason: 'claimed' },
  );
});

test('an occupied night tells the refresh to stop', () => {
  assert.deepEqual(
    catalogueClaimDecision({ run: false, pacific_night: '2026-12-10', reason: 'in_progress' }),
    { action: 'skip', pacificNight: '2026-12-10', reason: 'in_progress' },
  );
  assert.deepEqual(
    catalogueClaimDecision({ run: false, pacific_night: '2026-12-10', reason: 'finished' }),
    { action: 'skip', pacificNight: '2026-12-10', reason: 'finished' },
  );
});

test('a claim response without a night is not a decision', () => {
  assert.equal(catalogueClaimDecision(null).action, 'invalid');
  assert.equal(catalogueClaimDecision({ run: true, reason: 'claimed' }).action, 'invalid');
  assert.equal(
    catalogueClaimDecision({ run: true, pacific_night: '12/10/2026', reason: 'claimed' }).action,
    'invalid',
  );
  assert.equal(catalogueClaimDecision({ run: 'true', pacific_night: '2026-12-10', reason: 'claimed' }).action, 'invalid');
});
