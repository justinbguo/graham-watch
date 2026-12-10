import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildRefreshEmail, evaluateShop, previousSuccessfulRun } from './refresh-email.mjs';

const BASE_SHOP = {
  ok: true,
  fatal: false,
  skipped: false,
  dealerId: '11111111-1111-1111-1111-111111111111',
  name: 'Goldfingers Vintage',
  website: 'https://goldfingersvintage.com',
  error: null,
  publishError: null,
  status: 200,
  found: 40,
  changed: 1,
  added: 2,
  retired: 1,
  relisted: 0,
  published: 2,
  listingsSkipped: 0,
  pending: 0,
  complete: true,
};

test('previousSuccessfulRun skips the current run when already recorded', () => {
  const runs = [
    { ok: true, skipped: false, found: 10 },
    { ok: false, skipped: false, found: 0 },
    { ok: true, skipped: false, found: 42 },
  ];
  assert.equal(previousSuccessfulRun(runs, true)?.found, 42);
  assert.equal(previousSuccessfulRun(runs, false)?.found, 10);
});

test('evaluateShop flags a 50%+ drop in watches returned as WARN', () => {
  const row = evaluateShop(
    { ...BASE_SHOP, found: 12 },
    {
      runsNewestFirst: [
        { ok: true, skipped: false, found: 12 },
        { ok: true, skipped: false, found: 40 },
      ],
      includesCurrentRun: true,
    }
  );
  assert.equal(row.status, 'WARN');
  assert.equal(row.delta, -28);
  assert.ok(row.checks.some((check) => check.includes('40 -> 12')));
});

test('buildRefreshEmail puts failed shops first and reflects status in subject', () => {
  const failed = {
    ...BASE_SHOP,
    dealerId: '22222222-2222-2222-2222-222222222222',
    name: 'Broken Shop',
    website: 'https://broken.example',
    ok: false,
    found: 0,
    error: 'HTTP 546',
  };
  const email = buildRefreshEmail({
    results: [BASE_SHOP, failed],
    exitCode: 1,
    runUrl: 'https://github.com/org/repo/actions/runs/123',
    finishedAt: '2026-12-09T14:00:00.000Z',
  });

  assert.match(email.subject, /FAILED — 1 failed, 1 ok/);
  assert.match(email.text, /HTTP 546/);
  assert.match(email.html, /Broken Shop/);
  assert.ok(email.text.indexOf('Broken Shop') < email.text.indexOf('Goldfingers Vintage'));
});
