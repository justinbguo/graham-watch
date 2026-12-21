import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  formatShop,
  MAX_SYNC_SLICES,
  refreshDealer,
  refreshExitCode,
  refreshFailureReason,
  runRefresh,
  SYNC_PAGE_BUDGET,
} from './refresh-run.mjs';

const GOLD = {
  id: '11111111-1111-1111-1111-111111111111',
  name: 'Goldfingers',
  website: 'https://goldfingersvintage.com',
};
const OLD = {
  id: '22222222-2222-2222-2222-222222222222',
  name: 'Old School Seconds',
  website: 'https://oldschoolseconds.com',
};

function syncResponse(fields) {
  return {
    ok: true,
    status: 200,
    body: {
      bounded: true,
      phase: 'sync',
      results: [
        {
          ok: true,
          found: 0,
          changed: 0,
          added: 0,
          retired: 0,
          relisted: 0,
          published: 0,
          pending: 0,
          complete: true,
          ...fields,
        },
      ],
    },
  };
}

test('a shop with nothing to publish is one catalogue read and no model calls', async () => {
  const calls = [];
  const shop = await refreshDealer(GOLD, async (body) => {
    calls.push(body);
    return syncResponse({
      website: GOLD.website,
      name: GOLD.name,
      found: 569,
      changed: 0,
      pending: 0,
    });
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].dealerId, GOLD.id);
  assert.equal(calls[0].phase, 'sync');
  assert.equal(calls[0].page, 1);
  assert.equal(calls[0].pageBudget, SYNC_PAGE_BUDGET);
  assert.equal(typeof calls[0].readAt, 'string');
  assert.equal(shop.ok, true);
  assert.equal(shop.published, 0);
  assert.equal(shop.pending, 0);
  assert.deepEqual(formatShop(shop), [
    'https://goldfingersvintage.com',
    '  read 569, 0 changed, 0 new, 0 retired, 0 relisted, 0 published',
  ]);
});

test('dry-run: each shop is its own calls, and a backlog is published a slice at a time', async () => {
  const calls = [];
  let pending = 4;
  const { results, exitCode } = await runRefresh([GOLD, OLD], async (body) => {
    calls.push({ ...body });
    if (body.dealerId === GOLD.id) {
      return syncResponse({ website: GOLD.website, found: 569, changed: 0, pending: 0 });
    }
    if (body.phase === 'sync') {
      return syncResponse({ website: OLD.website, found: 80, changed: 4, pending: 4 });
    }
    pending -= 2;
    return {
      ok: true,
      status: 200,
      body: {
        bounded: true,
        phase: 'publish',
        results: [{ ok: true, published: 2, processed: 2, pending }],
      },
    };
  });

  assert.deepEqual(
    calls.map((call) => `${call.dealerId.slice(0, 8)}:${call.phase}`),
    [`${GOLD.id.slice(0, 8)}:sync`, `${OLD.id.slice(0, 8)}:sync`, `${OLD.id.slice(0, 8)}:publish`, `${OLD.id.slice(0, 8)}:publish`]
  );
  assert.equal(calls.some((call) => !call.dealerId), false);
  assert.equal(exitCode, 0);
  assert.equal(results[0].found, 569);
  assert.equal(results[1].published, 4);
  assert.equal(results[1].pending, 0);
});

test('a 546 on one shop is logged and the next shop still runs', async () => {
  const calls = [];
  const { results, exitCode } = await runRefresh([OLD, GOLD], async (body) => {
    calls.push(body.dealerId);
    if (body.dealerId === OLD.id) {
      return {
        ok: false,
        status: 546,
        body: {
          code: 'WORKER_RESOURCE_LIMIT',
          message: 'Function failed due to not having enough compute resources',
        },
      };
    }
    return syncResponse({ website: GOLD.website, found: 569, pending: 0 });
  });

  assert.deepEqual(calls, [OLD.id, GOLD.id]);
  assert.equal(exitCode, 0);
  assert.equal(results[0].ok, false);
  assert.match(results[0].error, /HTTP 546/);
  assert.equal(results[1].ok, true);
  assert.match(refreshFailureReason(results), /HTTP 546/);
  assert.deepEqual(formatShop(results[0]).slice(1), [
    '  failed: Function failed due to not having enough compute resources (HTTP 546)',
  ]);
});

test('every shop failing the catalogue read fails the job', async () => {
  const { exitCode } = await runRefresh([GOLD, OLD], async () => ({
    ok: false,
    status: 546,
    body: { message: 'CPU Time exceeded' },
  }));
  assert.equal(exitCode, 1);
});

test('a statement timeout on one shop is a warning and the next shop still runs', async () => {
  const calls = [];
  const { results, exitCode } = await runRefresh([OLD, GOLD], async (body) => {
    calls.push(body.dealerId);
    if (body.dealerId === OLD.id) {
      return syncResponse({
        ok: false,
        error: 'canceling statement due to statement timeout',
      });
    }
    return syncResponse({ website: GOLD.website, found: 569, pending: 0 });
  });

  assert.deepEqual(calls, [OLD.id, GOLD.id]);
  assert.equal(results[0].ok, false);
  assert.match(results[0].error, /statement timeout/);
  assert.equal(results[1].ok, true);
  assert.equal(exitCode, 0);
});

test('one unreachable shop does not fail the job', async () => {
  const { results, exitCode } = await runRefresh([OLD, GOLD], async (body) => {
    if (body.dealerId === OLD.id) {
      return {
        ok: false,
        status: 0,
        body: { error: 'The product feed did not answer, so this catalogue was not read.' },
      };
    }
    return syncResponse({ website: GOLD.website, found: 569, pending: 0 });
  });
  assert.equal(results[0].ok, false);
  assert.equal(results[0].retired, 0);
  assert.equal(results[1].ok, true);
  assert.equal(exitCode, 0);
});

test('two failed shops fail the job', async () => {
  const { exitCode } = await runRefresh([OLD, GOLD], async (body) => {
    if (body.dealerId === OLD.id) {
      return {
        ok: false,
        status: 0,
        body: { error: 'The product feed did not answer, so this catalogue was not read.' },
      };
    }
    return { ok: false, status: 546, body: { message: 'CPU Time exceeded' } };
  });
  assert.equal(exitCode, 1);
});

test('a shop dark for more than 3 days fails the job', () => {
  const now = Date.parse('2026-12-21T14:00:00.000Z');
  const failed = {
    ok: false,
    fatal: false,
    skipped: false,
    dealerId: OLD.id,
    website: OLD.website,
    error: 'The product feed did not answer, so this catalogue was not read.',
    publishError: null,
  };
  const healthy = {
    ok: true,
    fatal: false,
    skipped: false,
    dealerId: GOLD.id,
    website: GOLD.website,
    error: null,
    publishError: null,
  };
  const recent = new Map([
    [
      OLD.id,
      [
        { ok: false, skipped: false, finished_at: '2026-12-21T14:00:00.000Z' },
        { ok: true, skipped: false, finished_at: '2026-12-19T14:00:00.000Z' },
      ],
    ],
  ]);
  const dark = new Map([
    [
      OLD.id,
      [
        { ok: false, skipped: false, finished_at: '2026-12-21T14:00:00.000Z' },
        { ok: true, skipped: false, finished_at: '2026-12-17T13:00:00.000Z' },
      ],
    ],
  ]);
  assert.equal(refreshExitCode([failed, healthy], recent, now), 0);
  assert.equal(refreshExitCode([failed, healthy], dark, now), 1);
  assert.match(refreshFailureReason([failed, healthy], dark, now), /dark for more than 3 days/);
});

test('a night where every shop hits a statement timeout still fails', async () => {
  const { results, exitCode } = await runRefresh([OLD, GOLD], async () =>
    syncResponse({
      ok: false,
      error: 'canceling statement due to statement timeout',
    }),
  );
  assert.equal(results.every((shop) => shop.ok), false);
  assert.equal(exitCode, 1);
  assert.match(refreshFailureReason(results), /2 shops failed/);
});

test('a publish error other than a gateway 503 or a statement timeout fails the run and the next shop still runs', async () => {
  const calls = [];
  const { results, exitCode } = await runRefresh([OLD, GOLD], async (body) => {
    calls.push(body.dealerId);
    if (body.dealerId === OLD.id && body.phase === 'publish') {
      return { ok: false, status: 500, body: { message: 'relation listings does not exist' } };
    }
    if (body.dealerId === OLD.id) return syncResponse({ website: OLD.website, pending: 2, found: 2 });
    return syncResponse({ website: GOLD.website, found: 569, pending: 0 });
  });

  assert.deepEqual(calls, [OLD.id, OLD.id, GOLD.id]);
  assert.equal(results[0].ok, true);
  assert.match(results[0].publishError, /relation listings does not exist/);
  assert.equal(results[1].ok, true);
  assert.equal(exitCode, 0);
});

test('a statement timeout while publishing one shop is a warning and the next shop still runs', async () => {
  const calls = [];
  const { results, exitCode } = await runRefresh([OLD, GOLD], async (body) => {
    calls.push(body.dealerId);
    if (body.dealerId === OLD.id && body.phase === 'publish') {
      return { ok: false, status: 500, body: { message: 'canceling statement due to statement timeout' } };
    }
    if (body.dealerId === OLD.id) return syncResponse({ website: OLD.website, pending: 2, found: 2 });
    return syncResponse({ website: GOLD.website, found: 569, pending: 0 });
  });

  assert.deepEqual(calls, [OLD.id, OLD.id, GOLD.id]);
  assert.equal(results[0].ok, true);
  assert.match(results[0].publishError, /statement timeout/);
  assert.equal(results[1].ok, true);
  assert.equal(exitCode, 0);
});

test('a gateway 503 on one shop is a warning and the next shop still runs', async () => {
  const calls = [];
  const { results, exitCode } = await runRefresh([OLD, GOLD], async (body) => {
    calls.push(body.dealerId);
    if (body.dealerId === OLD.id) {
      if (body.phase === 'publish') return { ok: false, status: 503, body: 'HTTP 503' };
      return syncResponse({ website: OLD.website, pending: 2, found: 2 });
    }
    return syncResponse({ website: GOLD.website, found: 569, pending: 0 });
  });

  assert.deepEqual(calls, [OLD.id, OLD.id, GOLD.id]);
  assert.equal(exitCode, 0);
  assert.equal(results.length, 2);
  assert.equal(results[0].fatal, false);
  assert.equal(results[0].ok, true);
  assert.equal(results[0].publishError, 'HTTP 503 (HTTP 503)');
  assert.equal(results[1].ok, true);
});

test('a gateway 503 while reading one catalogue still refreshes the next shop', async () => {
  const calls = [];
  const { results, exitCode } = await runRefresh([OLD, GOLD], async (body) => {
    calls.push(body.dealerId);
    if (body.dealerId === OLD.id) return { ok: false, status: 503, body: 'HTTP 503' };
    return syncResponse({ website: GOLD.website, found: 569, pending: 0 });
  });

  assert.deepEqual(calls, [OLD.id, GOLD.id]);
  assert.equal(exitCode, 0);
  assert.equal(results[0].fatal, false);
  assert.match(results[0].error, /HTTP 503/);
  assert.equal(results[1].ok, true);
});

test('a rejected key stops the run before the next shop', async () => {
  const calls = [];
  const { results, exitCode } = await runRefresh([OLD, GOLD], async (body) => {
    calls.push(body);
    if (body.phase === 'sync') {
      return syncResponse({ website: OLD.website, pending: 2 });
    }
    return { ok: false, status: 503, body: { error: 'OPENAI_API_KEY is not set.' } };
  });

  assert.equal(calls.length, 2);
  assert.equal(calls[1].phase, 'publish');
  assert.equal(results.length, 1);
  assert.equal(results[0].fatal, true);
  assert.equal(results[0].ok, true);
  assert.equal(exitCode, 1);
  assert.equal(refreshFailureReason(results), 'OPENAI_API_KEY is not set. (HTTP 503)');
});

test('an older function that already drained the shop is not asked to publish again', async () => {
  const calls = [];
  await refreshDealer(OLD, async (body) => {
    calls.push(body.phase);
    return {
      ok: true,
      status: 200,
      body: {
        results: [{ ok: true, found: 10, pending: 10, published: 10, complete: true }],
      },
    };
  });
  assert.deepEqual(calls, ['sync']);
});

test('a publish slice that moves nothing is not retried in a loop', async () => {
  let publishes = 0;
  const shop = await refreshDealer(OLD, async (body) => {
    if (body.phase === 'sync') return syncResponse({ pending: 6, found: 6, changed: 6 });
    publishes += 1;
    return {
      ok: true,
      status: 200,
      body: { bounded: true, results: [{ ok: true, published: 0, processed: 0, pending: 6 }] },
    };
  });
  assert.equal(publishes, 1);
  assert.equal(shop.pending, 6);
  assert.match(formatShop(shop).at(-1), /6 still waiting/);
});

test('catalogue skips and publish skips add up on the shop', async () => {
  const shop = await refreshDealer(OLD, async (body) => {
    if (body.phase === 'sync') return syncResponse({ found: 8, pending: 2, skipped: 3 });
    return {
      ok: true,
      status: 200,
      body: { bounded: true, results: [{ ok: true, published: 1, skipped: 1, processed: 2, pending: 0 }] },
    };
  });
  assert.equal(shop.listingsSkipped, 4);
  assert.equal(shop.published, 1);
  assert.match(formatShop(shop)[1], /1 published, 4 skipped/);
});

test('the per-night cap leaves the rest of the queue for the next run', async () => {
  let publishes = 0;
  const shop = await refreshDealer(
    OLD,
    async (body) => {
      if (body.phase === 'sync') return syncResponse({ pending: 100, found: 100, changed: 100 });
      publishes += 1;
      return {
        ok: true,
        status: 200,
        body: {
          bounded: true,
          results: [{ ok: true, published: 2, processed: 2, pending: 100 - publishes * 2 }],
        },
      };
    },
    2
  );
  assert.equal(publishes, 2);
  assert.equal(shop.published, 4);
  assert.equal(shop.pending, 96);
  assert.equal(shop.ok, true);
});

test('a catalogue that names a next page is read again before anything is published', async () => {
  const calls = [];
  let firstReadAt = null;
  const shop = await refreshDealer(OLD, async (body) => {
    calls.push(body.phase === 'sync' ? body.page : body.phase);
    if (body.phase === 'sync' && body.page === 1) {
      firstReadAt = body.readAt;
      return syncResponse({
        found: 10,
        added: 10,
        pending: 0,
        complete: false,
        nextPage: 9,
        carry: { found: 10, added: 10, changed: 0, retired: 0, relisted: 0, skipped: 0 },
      });
    }
    if (body.phase === 'sync') {
      assert.equal(body.page, 9);
      assert.equal(body.readAt, firstReadAt);
      assert.equal(body.carry.found, 10);
      return syncResponse({ found: 14, added: 11, pending: 2, complete: true });
    }
    return {
      ok: true,
      status: 200,
      body: { bounded: true, results: [{ ok: true, published: 2, processed: 2, pending: 0 }] },
    };
  });

  assert.deepEqual(calls, [1, 9, 'publish']);
  assert.equal(shop.found, 14);
  assert.equal(shop.published, 2);
});

test('a shop that still names a next page at the slice cap leaves the read open', async () => {
  const calls = [];
  const { results, exitCode } = await runRefresh([OLD], async (body) => {
    calls.push(body.phase);
    return syncResponse({
      nextPage: body.page + SYNC_PAGE_BUDGET,
      pending: 0,
      complete: false,
      found: 10,
      retired: 0,
    });
  });

  const shop = results[0];
  const resumePage = 1 + MAX_SYNC_SLICES * SYNC_PAGE_BUDGET;
  assert.equal(calls.filter((phase) => phase === 'sync').length, MAX_SYNC_SLICES);
  assert.equal(calls.includes('publish'), false);
  assert.equal(shop.pending, 0);
  assert.equal(shop.ok, true);
  assert.equal(shop.complete, false);
  assert.equal(shop.error, null);
  assert.equal(shop.resumePage, resumePage);
  assert.equal(shop.retired, 0);
  assert.equal(exitCode, 0);
  assert.match(formatShop(shop)[1], /incomplete read/);
  assert.equal(formatShop(shop).includes(`  catalogue read continues at page ${resumePage}`), true);
});

test('a second run continues the open page and publishes when the read finishes', async () => {
  let cursor = null;
  const served = [];
  const end = 1 + MAX_SYNC_SLICES * SYNC_PAGE_BUDGET;
  const invoke = async (body) => {
    if (body.phase !== 'sync') {
      return {
        ok: true,
        status: 200,
        body: { bounded: true, results: [{ ok: true, published: 2, processed: 2, pending: 0 }] },
      };
    }
    const page = body.page === 1 && cursor != null ? cursor : body.page;
    served.push(page);
    const finished = page >= end;
    cursor = finished ? null : page + SYNC_PAGE_BUDGET;
    return syncResponse({
      ...(finished ? {} : { nextPage: cursor }),
      pending: finished ? 2 : 0,
      complete: finished,
      found: 4,
      retired: 0,
    });
  };

  const first = await runRefresh([OLD], invoke);
  assert.equal(first.exitCode, 0);
  assert.equal(first.results[0].ok, true);
  assert.equal(first.results[0].complete, false);
  assert.equal(first.results[0].error, null);
  assert.equal(first.results[0].published, 0);
  assert.equal(first.results[0].retired, 0);
  assert.equal(first.results[0].resumePage, end);

  const second = await runRefresh([OLD], invoke);
  assert.equal(second.exitCode, 0);
  assert.equal(second.results[0].ok, true);
  assert.equal(second.results[0].complete, true);
  assert.equal(second.results[0].published, 2);
  assert.equal(new Set(served).size, served.length);
  assert.equal(served.filter((page) => page === 1).length, 1);
  assert.equal(served.at(-1), end);
});

test('a shop that finishes on the eighth slice still publishes', async () => {
  let syncs = 0;
  const { results, exitCode } = await runRefresh([OLD], async (body) => {
    if (body.phase === 'publish') {
      return {
        ok: true,
        status: 200,
        body: { bounded: true, results: [{ ok: true, published: 2, processed: 2, pending: 0 }] },
      };
    }
    syncs += 1;
    if (syncs < 8) {
      return syncResponse({
        nextPage: body.page + SYNC_PAGE_BUDGET,
        pending: 0,
        complete: false,
      });
    }
    return syncResponse({ found: 80, pending: 2, complete: true });
  });

  assert.equal(syncs, 8);
  assert.equal(results[0].ok, true);
  assert.equal(results[0].published, 2);
  assert.equal(results[0].pending, 0);
  assert.equal(exitCode, 0);
});

test('a revoked shop the function refuses is not a failed refresh', async () => {
  const shop = await refreshDealer(OLD, async () => ({
    ok: true,
    status: 200,
    body: { bounded: true, shops: 0, results: [] },
  }));
  assert.equal(shop.ok, true);
  assert.equal(shop.skipped, true);
  assert.match(formatShop(shop)[1], /not an approved shop/);
});

const SWEEP_DEALER = '33333333-3333-3333-3333-333333333333';

function sweepSync(open) {
  return {
    bounded: true,
    results: [
      {
        ok: true,
        website: 'https://oldschoolseconds.com',
        found: open ? 10 : 4,
        changed: 0,
        added: open ? 10 : 0,
        retired: 0,
        relisted: 0,
        published: 0,
        pending: 0,
        complete: !open,
        ...(open ? { nextPage: 9 } : {}),
      },
    ],
  };
}

function startSweep(open) {
  const hits = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    hits.push(url.pathname);
    const json = (payload) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(payload));
    };
    if (url.pathname === '/rest/v1/dealers') {
      json([{ id: SWEEP_DEALER, name: 'Old School Seconds', website: 'https://oldschoolseconds.com' }]);
      return;
    }
    if (url.pathname === '/functions/v1/import-listings') {
      json(sweepSync(open));
      return;
    }
    if (url.pathname === '/rest/v1/rpc/purge_unclaimed_guest_events') {
      json(0);
      return;
    }
    if (url.pathname === '/rest/v1/rpc/catalogue_photo_gaps') {
      json([]);
      return;
    }
    json([]);
  });
  return new Promise((resolve, reject) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (address == null || typeof address === 'string') {
        reject(new Error('sweep stub did not bind'));
        return;
      }
      resolve({ server, hits, port: address.port });
    });
  });
}

function runSweep(port, dealerId) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['scripts/refresh.mjs', ...(dealerId ? [dealerId] : [])], {
      cwd: fileURLToPath(new URL('..', import.meta.url)),
      env: {
        ...process.env,
        GRAHAM_CRON_SECRET: 'refresh-next-page-test',
        SUPABASE_URL: `http://127.0.0.1:${port}`,
        SUPABASE_ANON_KEY: 'anon',
        SUPABASE_SERVICE_ROLE_KEY: 'service',
        GITHUB_ACTIONS: '',
        GITHUB_STEP_SUMMARY: '',
      },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

test('a one-shop run that finishes skips the purge', async () => {
  const sweep = await startSweep(false);
  try {
    const run = await runSweep(sweep.port, SWEEP_DEALER);
    assert.equal(run.code, 0, run.stderr);
    assert.equal(sweep.hits.includes('/rest/v1/rpc/purge_unclaimed_guest_events'), false);
    assert.equal(sweep.hits.includes('/functions/v1/import-listings'), true);
  } finally {
    await new Promise((resolve) => sweep.server.close(resolve));
  }
});

test('a full run that leaves a catalogue read open exits clean and purges', async () => {
  const sweep = await startSweep(true);
  try {
    const run = await runSweep(sweep.port, null);
    assert.equal(run.code, 0, `${run.stdout}\n${run.stderr}`);
    assert.equal(sweep.hits.includes('/rest/v1/rpc/purge_unclaimed_guest_events'), true);
    assert.equal(sweep.hits.filter((path) => path === '/functions/v1/import-listings').length, MAX_SYNC_SLICES);
    assert.match(run.stdout, /catalogue read continues at page 9/);
  } finally {
    await new Promise((resolve) => sweep.server.close(resolve));
  }
});

test('a full run that finishes inside the slice cap purges and neither seals nor notifies', async () => {
  const sweep = await startSweep(false);
  try {
    const run = await runSweep(sweep.port, null);
    assert.equal(run.code, 0, run.stderr);
    assert.equal(sweep.hits.includes('/rest/v1/rpc/purge_unclaimed_guest_events'), true);
    assert.equal(sweep.hits.includes('/rest/v1/rpc/seal_catalogue_batch'), false);
    assert.equal(sweep.hits.includes('/functions/v1/notify-drops'), false);
  } finally {
    await new Promise((resolve) => sweep.server.close(resolve));
  }
});
