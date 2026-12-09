#!/usr/bin/env node
/**
 * Drive a local Graham stack. Every command refuses the hosted project.
 *
 *   node .cursor/skills/verify-graham/control-graham.mjs <command> [--dry-run]
 *
 * Stdout is one JSON object. Progress and errors go to stderr as JSON when
 * the command fails.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { localStatus } from '../../../scripts/_env.mjs';
import { commandSeedFeed, commandVerifyFeed } from './feed.mjs';

const SKILL = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(SKILL, '../../..');
const RUN = path.join(SKILL, '.run');
const WEB_DIR = path.join(RUN, 'web');
const STATE = path.join(RUN, 'state.json');
const FUNCTIONS_ENV = path.join(ROOT, 'supabase', 'functions', '.env');

const PRODUCTION_REF = 'hbxgxtbtefpyutyqafoi';
const OPERATOR_SECRET = 'sb_secret_local_operator_bot';
const CATALOG_NAME = 'graham-catalog-shop';
const CATALOG_ORIGIN = `http://${CATALOG_NAME}:8799`;
const OPENAI_BASE_URL = `${CATALOG_ORIGIN}/v1/chat/completions`;
const OPENAI_LOCAL_KEY = 'local-catalog-proof';
const WEB_PORT = 8091;
const EXCLUDED = [
  'realtime',
  'studio',
  'imgproxy',
  'logflare',
  'vector',
  'postgres-meta',
  'storage-api',
];

process.env.PATH = `${path.join(ROOT, 'node_modules', '.bin')}${path.delimiter}${process.env.PATH ?? ''}`;

function evidenceDir() {
  if (process.env.GRAHAM_EVIDENCE_DIR) return process.env.GRAHAM_EVIDENCE_DIR;
  if (existsSync('/opt/cursor/artifacts')) return '/opt/cursor/artifacts/verify-graham';
  return path.join(ROOT, 'artifacts', 'verify-graham');
}

function fail(error, hint, extra = {}) {
  process.stderr.write(`${JSON.stringify({ ok: false, error, hint, ...extra }, null, 2)}\n`);
  process.exit(1);
}

function ok(body) {
  process.stdout.write(`${JSON.stringify({ ok: true, ...body }, null, 2)}\n`);
}

function note(line) {
  process.stderr.write(`${line}\n`);
}

function assertLocalUrl(url, what) {
  if (!url) {
    fail(`${what} has no URL.`, 'Start the local stack: node .cursor/skills/verify-graham/control-graham.mjs up');
  }
  if (String(url).includes(PRODUCTION_REF)) {
    fail(
      `Refusing ${what}: the URL is the production project ${PRODUCTION_REF}.`,
      'Verification is local only. Do not point this CLI at the hosted project.',
    );
  }
  let host;
  try {
    host = new URL(url).hostname;
  } catch {
    fail(`${what} is not a URL: ${url}`, 'Use the URL from `supabase status` on this machine.');
  }
  if (host !== '127.0.0.1' && host !== 'localhost') {
    fail(
      `Refusing ${what}: host ${host} is not local.`,
      'This CLI only talks to 127.0.0.1. Run `up` and do not export a hosted SUPABASE_URL.',
    );
  }
}

function stack() {
  const status = localStatus();
  if (!status?.url || !status.anonKey || !status.serviceKey) return null;
  assertLocalUrl(status.url, 'the local stack');
  return status;
}

function requireStack() {
  const status = stack();
  if (!status) {
    fail(
      'The local Supabase stack is not running.',
      'Run: node .cursor/skills/verify-graham/control-graham.mjs up',
    );
  }
  return status;
}

function readState() {
  try {
    return JSON.parse(readFileSync(STATE, 'utf8'));
  } catch {
    return {};
  }
}

function writeState(patch) {
  mkdirSync(RUN, { recursive: true });
  writeFileSync(STATE, JSON.stringify({ ...readState(), ...patch }, null, 2));
}

function parseEnv(text) {
  const values = {};
  for (const line of text.split('\n')) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/);
    if (!match) continue;
    values[match[1]] = match[2].trim().replace(/^["']|["']$/g, '');
  }
  return values;
}

function commandLine(pid) {
  try {
    return readFileSync(`/proc/${pid}/cmdline`, 'utf8').replaceAll('\0', ' ');
  } catch {
    const result = spawnSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8' });
    return result.status === 0 ? result.stdout.trim() : '';
  }
}

async function api(url, path, { key, token = key, method = 'GET', body, prefer } = {}) {
  assertLocalUrl(url, path);
  const response = await fetch(`${url}${path}`, {
    method,
    headers: {
      apikey: key,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(prefer ? { Prefer: prefer } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }
  return { status: response.status, ok: response.ok, body: parsed };
}

function networkName() {
  const listed = spawnSync('docker', ['network', 'ls', '--format', '{{.Name}}'], { encoding: 'utf8' });
  const name = listed.stdout
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line.startsWith('supabase_network_graham'));
  if (!name) {
    fail(
      'The local Supabase docker network is not up.',
      'Run up first. The capture container joins that network so the edge function can reach it by name.',
    );
  }
  return name;
}

function writeFunctionEnv() {
  let current = {};
  if (existsSync(FUNCTIONS_ENV)) {
    const text = readFileSync(FUNCTIONS_ENV, 'utf8');
    if (text.includes(PRODUCTION_REF)) {
      fail(
        'supabase/functions/.env mentions the production project.',
        'Remove that file or delete the hosted URL. This CLI will not merge into it.',
      );
    }
    current = parseEnv(text);
  }
  const next = {
    ...current,
    GRAHAM_OPERATOR_SECRET: OPERATOR_SECRET,
    OPENAI_BASE_URL,
    OPENAI_API_KEY: OPENAI_LOCAL_KEY,
  };
  const lines = [
    '# Written by control-graham. Local verification only. Gitignored.',
    ...Object.entries(next).map(([key, value]) => `${key}=${value}`),
    '',
  ];
  writeFileSync(FUNCTIONS_ENV, lines.join('\n'));
}

function edgeEnv(name) {
  const result = spawnSync(
    'docker',
    ['exec', 'supabase_edge_runtime_graham-watch', 'printenv', name],
    { encoding: 'utf8' },
  );
  return result.status === 0 ? result.stdout.trim() : null;
}

function relaxLegacyForward() {
  // Docker on this image writes nft rules and also leaves an iptables-legacy
  // FORWARD policy of DROP. Container-to-container IPv4 then times out, and
  // GoTrue's migrate never reaches Postgres. GitHub-hosted runners do not
  // have that leftover policy. Setting it to ACCEPT is a no-op there.
  const listed = spawnSync('iptables-legacy', ['-S', 'FORWARD'], { encoding: 'utf8' });
  if (listed.status !== 0 || !listed.stdout.includes('-P FORWARD DROP')) return;
  const updated = spawnSync('sudo', ['iptables-legacy', '-P', 'FORWARD', 'ACCEPT'], { encoding: 'utf8' });
  if (updated.status !== 0) {
    fail(
      'Docker cannot forward IPv4 between containers.',
      'iptables-legacy FORWARD is DROP. Run: sudo iptables-legacy -P FORWARD ACCEPT. Then run up again.',
      { detail: updated.stderr },
    );
  }
  note('Set iptables-legacy FORWARD to ACCEPT so local Supabase containers can reach Postgres.');
}

function runSupabase(args) {
  const result = spawnSync('supabase', args, {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 15 * 60 * 1000,
  });
  return result;
}

async function waitForApi(status) {
  const deadline = Date.now() + 60_000;
  let last = null;
  while (Date.now() < deadline) {
    last = await api(status.url, '/rest/v1/dealers?select=id&limit=1', { key: status.serviceKey });
    if (last.ok) return;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  fail(
    'The local API is up but a dealers read failed.',
    'Migrations or seed may still be applying. Run up again.',
    { detail: last },
  );
}

async function commandUp(dryRun) {
  const plan = {
    command: 'up',
    exclude: EXCLUDED,
    functionEnv: {
      OPENAI_BASE_URL,
      GRAHAM_OPERATOR_SECRET: 'set locally, not printed',
    },
  };
  if (dryRun) {
    ok({ ...plan, dryRun: true });
    return;
  }
  if (spawnSync('docker', ['info'], { encoding: 'utf8' }).status !== 0) {
    fail('Docker is not running.', 'Start Docker, then run up again. supabase start needs it.');
  }
  relaxLegacyForward();
  writeFunctionEnv();
  const running = stack();
  const envMatches = running
    && edgeEnv('GRAHAM_OPERATOR_SECRET') === OPERATOR_SECRET
    && edgeEnv('OPENAI_BASE_URL') === OPENAI_BASE_URL
    && edgeEnv('OPENAI_API_KEY') === OPENAI_LOCAL_KEY;
  if (!envMatches) {
    if (running) {
      note('Restarting the local stack so the edge runtime picks up the operator secret.');
      const stopped = runSupabase(['stop']);
      if (stopped.status !== 0) {
        fail('supabase stop failed.', 'Read the detail. Do not stop containers by image name.', {
          detail: `${stopped.stderr}`.slice(-2000),
        });
      }
    }
    note(`Starting local Supabase without ${EXCLUDED.join(', ')}.`);
    const started = runSupabase(['start', '-x', EXCLUDED.join(',')]);
    if (started.status !== 0) {
      fail(
        'supabase start failed.',
        'The log tail is in detail. Verification excludes studio and realtime; the database job in CI still starts the full stack.',
        { detail: `${started.stdout}\n${started.stderr}`.slice(-4000) },
      );
    }
  }
  const status = requireStack();
  await waitForApi(status);
  const pointed = spawnSync(process.execPath, ['scripts/env.mjs', 'local'], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  if (pointed.status !== 0) {
    fail(
      'Could not point the app at the local stack.',
      'npm run env -- local writes .env.local from supabase status. Run it after the stack is healthy.',
      { detail: pointed.stderr },
    );
  }
  writeState({ webPid: readState().webPid ?? null });
  ok({
    ...plan,
    url: status.url,
    ready: true,
  });
}

function webUp() {
  const state = readState();
  if (state.webPid && commandLine(state.webPid).includes('web-server.mjs')) {
    return state.webPid;
  }
  return null;
}

function listenerPid(port) {
  const listed = spawnSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], { encoding: 'utf8' });
  const pid = Number(String(listed.stdout ?? '').trim().split('\n').find(Boolean));
  return Number.isInteger(pid) && pid > 0 ? pid : null;
}

function newestMtime(dir) {
  let newest = 0;
  if (!existsSync(dir)) return newest;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) newest = Math.max(newest, newestMtime(full));
    else newest = Math.max(newest, statSync(full).mtimeMs);
  }
  return newest;
}

function exportIsStale() {
  const indexHtml = path.join(WEB_DIR, 'index.html');
  if (!existsSync(indexHtml)) return true;
  return statSync(indexHtml).mtimeMs < newestMtime(path.join(ROOT, 'src'));
}

async function stopWebServer() {
  const existing = webUp();
  if (!existing) return;
  try {
    process.kill(existing, 'SIGTERM');
  } catch {
  }
  writeState({ webPid: null });
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    try {
      await fetch(`http://127.0.0.1:${WEB_PORT}/`);
    } catch {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  fail(
    'The previous web server is still answering.',
    'The export is older than src. web restarts it so the proof is this build. Stop the process on port 8091 and rerun.',
  );
}

async function commandWeb(dryRun) {
  if (dryRun) {
    ok({ command: 'web', dryRun: true, port: WEB_PORT, dir: WEB_DIR });
    return;
  }
  requireStack();
  if (exportIsStale()) {
    await stopWebServer();
    rmSync(WEB_DIR, { recursive: true, force: true });
  }
  const existing = webUp();
  if (existing) {
    ok({ command: 'web', url: `http://127.0.0.1:${WEB_PORT}`, pid: existing, reused: true });
    return;
  }
  mkdirSync(RUN, { recursive: true });
  if (!existsSync(path.join(WEB_DIR, 'index.html'))) {
    note('Exporting the Expo web build. The first export compiles the app.');
    const exported = spawnSync(
      'npx',
      ['expo', 'export', '--platform', 'web', '--output-dir', WEB_DIR],
      { cwd: ROOT, encoding: 'utf8', timeout: 15 * 60 * 1000, env: { ...process.env, CI: '1', EXPO_NO_TELEMETRY: '1' } },
    );
    if (exported.status !== 0 || !existsSync(path.join(WEB_DIR, 'index.html'))) {
      fail(
        'The Expo web export failed.',
        'The app must point at the local stack (`up` writes .env.local). The tail of the export is in detail.',
        { detail: `${exported.stdout}\n${exported.stderr}`.slice(-4000) },
      );
    }
  }
  const child = spawn(process.execPath, [path.join(SKILL, 'web-server.mjs'), WEB_DIR, String(WEB_PORT)], {
    cwd: ROOT,
    detached: true,
    stdio: 'ignore',
  });
  child.unref();
  writeState({ webPid: child.pid });
  const deadline = Date.now() + 15_000;
  let ready = false;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${WEB_PORT}/`);
      if (response.ok) {
        ready = true;
        break;
      }
    } catch {
      // The process is still binding the port.
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  if (!ready) {
    fail('The web server did not answer.', `It should listen on 127.0.0.1:${WEB_PORT}.`);
  }
  const bound = listenerPid(WEB_PORT);
  if (bound !== child.pid) {
    try {
      process.kill(child.pid, 'SIGTERM');
    } catch {
    }
    writeState({ webPid: null });
    fail(
      `Port ${WEB_PORT} answered from another process.`,
      'The screenshot has to be this worktree. Stop the other server on 8091 and rerun.',
      { listener: bound, command: bound ? commandLine(bound) : '' },
    );
  }
  ok({ command: 'web', url: `http://127.0.0.1:${WEB_PORT}`, pid: child.pid, reused: false });
}

async function loadChromium() {
  try {
    const { chromium } = await import('playwright');
    return chromium;
  } catch {
    fail(
      'Playwright is not installed.',
      'From the repo root: npm install --save-dev playwright && npx playwright install chromium',
    );
  }
}

function commandCleanup(dryRun) {
  const state = readState();
  const webPid = state.webPid ?? null;
  const webCmd = webPid ? commandLine(webPid) : '';
  const killWeb = Boolean(webPid && webCmd.includes('web-server.mjs'));
  if (dryRun) {
    ok({
      command: 'cleanup',
      dryRun: true,
      wouldStopSupabase: true,
      wouldRemoveCatalog: CATALOG_NAME,
      wouldKillWebPid: killWeb ? webPid : null,
      keepsEvidence: evidenceDir(),
    });
    return;
  }
  if (killWeb) {
    try {
      process.kill(webPid, 'SIGTERM');
    } catch {
    }
  }
  spawnSync('docker', ['rm', '-f', CATALOG_NAME], { encoding: 'utf8' });
  const stopped = runSupabase(['stop']);
  writeState({ webPid: null });
  ok({
    command: 'cleanup',
    webStopped: killWeb,
    catalogRemoved: true,
    supabaseStopExit: stopped.status,
    evidenceDir: evidenceDir(),
  });
}

function operatorCall(status, body, token) {
  return api(status.url, '/functions/v1/operator-bot', {
    key: status.anonKey,
    token,
    method: 'POST',
    body,
  });
}

async function ensureWeb() {
  if (webUp()) return null;
  const child = spawnSync(process.execPath, [process.argv[1], 'web'], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 15 * 60 * 1000,
  });
  if (child.status !== 0 || !webUp()) {
    return 'The web build is not being served. The web command did not start, so the feed was not opened.';
  }
  return null;
}

function startCatalogShop() {
  spawnSync('docker', ['rm', '-f', CATALOG_NAME], { encoding: 'utf8' });
  const started = spawnSync(
    'docker',
    [
      'run',
      '-d',
      '--name',
      CATALOG_NAME,
      '--network',
      networkName(),
      '-v',
      `${SKILL}:/app:ro`,
      'node:22-alpine',
      'node',
      '/app/shop-server.mjs',
    ],
    { encoding: 'utf8' },
  );
  if (started.status !== 0) {
    fail(
      'The catalogue shop container did not start.',
      'Docker must be running. Publish reads photos and chat completions from http://graham-catalog-shop:8799.',
      { detail: `${started.stderr}\n${started.stdout}`.trim() },
    );
  }
}

function flag(args, name) {
  const index = args.indexOf(name);
  if (index === -1) return { args, value: null };
  const value = args[index + 1];
  if (!value || value.startsWith('--')) fail(`${name} needs a value.`, 'Pass it immediately after the flag.');
  return { args: args.filter((_, item) => item !== index && item !== index + 1), value };
}

const raw = process.argv.slice(2);
const dryRun = raw.includes('--dry-run');
const withoutDry = raw.filter((arg) => arg !== '--dry-run');
const labelFlag = flag(withoutDry, '--label');
const [command] = labelFlag.args;

const RESUME_SITE = 'https://resume-proof.graham.test';
const RESUME_SOURCE = `${RESUME_SITE}/collections/watches`;
const RESUME_COUNT = 240;

async function listingCounts(status) {
  const dealers = await api(status.url, '/rest/v1/dealers?select=id,name,website', {
    key: status.serviceKey,
  });
  if (!dealers.ok) return null;
  const counts = {};
  for (const dealer of dealers.body ?? []) {
    const rows = await api(
      status.url,
      `/rest/v1/listings?dealer_id=eq.${dealer.id}&select=id`,
      { key: status.serviceKey },
    );
    counts[dealer.website] = { name: dealer.name, listings: rows.body?.length ?? -1 };
  }
  return counts;
}

async function commandVerifyPublishResume(dryRun) {
  if (dryRun) {
    ok({
      command: 'verify-publish-resume',
      dryRun: true,
      queued: RESUME_COUNT,
      batch: 2,
      repairs: 'a listing stamped applied with no photographs',
    });
    return;
  }
  const status = requireStack();
  if (edgeEnv('GRAHAM_OPERATOR_SECRET') !== OPERATOR_SECRET) {
    fail(
      'The edge runtime has no local operator secret.',
      'Run up before verify-publish-resume.',
    );
  }
  startCatalogShop();
  const before = await listingCounts(status);
  const dealer = await api(status.url, '/rest/v1/dealers', {
    key: status.serviceKey,
    method: 'POST',
    prefer: 'return=representation',
    body: {
      name: 'Resume Proof',
      website: RESUME_SITE,
      permission: 'pending',
    },
  });
  const dealerId = dealer.body?.[0]?.id;
  if (!dealer.ok || !dealerId) {
    fail('Could not create the resume shop.', 'The insert uses the local service role.', { detail: dealer.body });
  }
  const job = await api(status.url, '/rest/v1/import_jobs', {
    key: status.serviceKey,
    method: 'POST',
    prefer: 'return=minimal',
    body: {
      dealer_id: dealerId,
      source_url: RESUME_SOURCE,
      provider: 'shopify',
      status: 'succeeded',
      finished_at: new Date().toISOString(),
      listings_created: 0,
    },
  });
  if (!job.ok) {
    fail('Could not record a fresh catalogue read.', 'A succeeded import_jobs row is what skips the site.', { detail: job.body });
  }

  const photo = (n) => `${CATALOG_ORIGIN}/photos/${n}.jpg`;
  const broken = await api(status.url, '/rest/v1/listings', {
    key: status.serviceKey,
    method: 'POST',
    prefer: 'return=representation',
    body: {
      dealer_id: dealerId,
      brand: 'Resume',
      model: 'Interrupted',
      price_cents: 120000,
      status: 'active',
    },
  });
  const brokenId = broken.body?.[0]?.id;
  if (!brokenId) fail('Could not store the interrupted listing.', 'It is inserted with the service role and no photographs.', { detail: broken.body });

  const rows = [{
    dealer_id: dealerId,
    provider: 'shopify',
    external_id: 'interrupted',
    source_url: `${RESUME_SITE}/products/interrupted`,
    raw: {
      externalId: 'interrupted',
      sourceUrl: `${RESUME_SITE}/products/interrupted`,
      title: 'Resume Interrupted',
      text: 'A 1968 proof watch whose gallery was never copied.',
      priceCents: 120000,
      currency: 'USD',
      available: true,
      photoUrls: [photo(1), photo(2), photo(3)],
    },
    text_hash: 'interrupted-text',
    content_hash: 'interrupted-content',
    extracted_hash: 'interrupted-text',
    applied_hash: 'interrupted-content',
    photos_hash: null,
    listing_id: brokenId,
    publish: true,
    available: true,
    extracted: {
      brand: 'Resume',
      model: 'Interrupted',
      priceCents: 120000,
      currency: 'USD',
      year: 1968,
    },
    first_seen_at: '2020-01-01T00:00:00.000Z',
  }];
  for (let i = 0; i < RESUME_COUNT; i += 1) {
    const id = `resume-${String(i).padStart(4, '0')}`;
    rows.push({
      dealer_id: dealerId,
      provider: 'shopify',
      external_id: id,
      source_url: `${RESUME_SITE}/products/${id}`,
      raw: {
        externalId: id,
        sourceUrl: `${RESUME_SITE}/products/${id}`,
        title: `Resume ${i}`,
        text: 'A 1968 proof watch.',
        priceCents: 100000 + i,
        currency: 'USD',
        available: true,
        photoUrls: [photo(1), photo(2), photo(3)],
      },
      text_hash: `text-${id}`,
      content_hash: `content-${id}`,
      extracted_hash: null,
      applied_hash: null,
      photos_hash: null,
      listing_id: null,
      publish: true,
      available: true,
      extracted: null,
      first_seen_at: new Date(Date.UTC(2021, 0, 1) + i * 1000).toISOString(),
    });
  }
  for (let i = 0; i < rows.length; i += 40) {
    const inserted = await api(status.url, '/rest/v1/source_items', {
      key: status.serviceKey,
      method: 'POST',
      prefer: 'return=minimal',
      body: rows.slice(i, i + 40),
    });
    if (!inserted.ok) {
      fail('Could not queue the catalogue.', 'source_items are inserted with the service role.', { detail: inserted.body });
    }
  }

  const calls = [];
  let pending = null;
  for (let n = 0; n < 200; n += 1) {
    const started = Date.now();
    const response = await operatorCall(status, { action: 'import', sourceUrl: RESUME_SOURCE }, OPERATOR_SECRET);
    const body = response.body ?? {};
    const publish = body.publish ?? {};
    calls.push({
      status: response.status,
      catalogue: body.catalogue ?? null,
      processed: publish.processed ?? null,
      pending: publish.pending ?? null,
      failed: publish.failed ?? null,
      ms: Date.now() - started,
    });
    if (!response.ok) break;
    pending = publish.pending;
    if (pending === 0 && body.catalogue === 'reused') break;
  }

  const photos = await api(
    status.url,
    `/rest/v1/listing_photos?listing_id=eq.${brokenId}&select=position`,
    { key: status.serviceKey },
  );
  const repaired = await api(
    status.url,
    `/rest/v1/source_items?listing_id=eq.${brokenId}&select=applied_hash,photos_hash`,
    { key: status.serviceKey },
  );
  const queued = await api(status.url, '/rest/v1/rpc/pending_source_item_count', {
    key: status.serviceKey,
    method: 'POST',
    body: { p_dealer_id: dealerId },
  });
  const after = await listingCounts(status);

  const gate = await api(status.url, '/rest/v1/dealers', {
    key: status.serviceKey,
    method: 'POST',
    prefer: 'return=representation',
    body: { name: 'Gallery Gate', website: 'https://gallery-gate.graham.test', permission: 'approved' },
  });
  const gateId = gate.body?.[0]?.id;
  const thin = await api(status.url, '/rest/v1/listings', {
    key: status.serviceKey,
    method: 'POST',
    prefer: 'return=representation',
    body: { dealer_id: gateId, brand: 'Gate', model: 'Thin', price_cents: 100, status: 'active' },
  });
  const thick = await api(status.url, '/rest/v1/listings', {
    key: status.serviceKey,
    method: 'POST',
    prefer: 'return=representation',
    body: { dealer_id: gateId, brand: 'Gate', model: 'Ready', price_cents: 100, status: 'active' },
  });
  const thinId = thin.body?.[0]?.id;
  const thickId = thick.body?.[0]?.id;
  if (thinId) {
    await api(status.url, '/rest/v1/listing_photos', {
      key: status.serviceKey,
      method: 'POST',
      prefer: 'return=minimal',
      body: { listing_id: thinId, position: 0, source_url: photo(1) },
    });
  }
  if (thickId) {
    await api(status.url, '/rest/v1/listing_photos', {
      key: status.serviceKey,
      method: 'POST',
      prefer: 'return=minimal',
      body: [0, 1, 2].map((position) => ({ listing_id: thickId, position, source_url: photo(position + 1) })),
    });
  }
  const anonThin = await api(status.url, `/rest/v1/listings?id=eq.${thinId}&select=id`, { key: status.anonKey });
  const anonThick = await api(status.url, `/rest/v1/listings?id=eq.${thickId}&select=id`, { key: status.anonKey });

  const untouched = Object.keys(before ?? {}).every((website) => {
    if (website === RESUME_SITE || website === 'https://gallery-gate.graham.test') return true;
    return before[website].listings === after?.[website]?.listings;
  });
  const publishCalls = calls.filter((call) => call.catalogue === 'reused');
  const bounded = publishCalls.every((call) => call.processed <= 2 && call.status === 200);
  const repairedPhotos = photos.body?.length ?? 0;
  const stamp = repaired.body?.[0];
  const queueRow = Array.isArray(queued.body) ? queued.body[0] : queued.body;
  const queuePending = typeof queueRow === 'number' ? queueRow : queueRow?.pending;
  const report = {
    command: 'verify-publish-resume',
    dealerId,
    queued: RESUME_COUNT + 1,
    calls: calls.length,
    catalogueReads: calls.filter((call) => call.catalogue === 'read').length,
    maxProcessed: Math.max(0, ...publishCalls.map((call) => call.processed ?? 0)),
    pending,
    queueCount: queuePending,
    repairedPhotos,
    appliedHash: stamp?.applied_hash ?? null,
    photosHash: stamp?.photos_hash ?? null,
    thinVisible: (anonThin.body?.length ?? 0) > 0,
    readyVisible: (anonThick.body?.length ?? 0) === 1,
    untouched,
    bounded,
    errors: calls.filter((call) => call.status !== 200).slice(0, 3),
  };
  const evidence = evidenceDir();
  mkdirSync(evidence, { recursive: true });
  writeFileSync(path.join(evidence, 'publish-resume.json'), JSON.stringify({ ...report, calls }, null, 2));
  const passed = pending === 0
    && bounded
    && repairedPhotos >= 3
    && stamp?.applied_hash
    && stamp?.photos_hash
    && report.thinVisible === false
    && report.readyVisible === true
    && untouched
    && queuePending === 0;
  if (!passed) {
    fail(
      'The resumable publish proof did not hold.',
      'A killed gallery stays queued, each call publishes at most two watches, and a shop with fewer than three photographs stays off the feed.',
      { detail: report },
    );
  }
  ok(report);
}

const commands = {
  up: () => commandUp(dryRun),
  web: () => commandWeb(dryRun),
  cleanup: () => commandCleanup(dryRun),
  'verify-publish-resume': () => commandVerifyPublishResume(dryRun),
  'seed-feed': () => commandSeedFeed({ dryRun, api, requireStack, fail, ok }),
  'verify-feed': () =>
    commandVerifyFeed({
      dryRun,
      label: labelFlag.value,
      api,
      requireStack,
      evidenceDir,
      fail,
      ok,
      note,
      ensureWeb,
      loadChromium,
      skillDir: SKILL,
      root: ROOT,
    }),
};

const run = commands[command];
if (!run) {
  fail(
    `Unknown command "${command ?? ''}".`,
    'Commands: up, web, seed-feed, verify-feed [--label before], verify-publish-resume, cleanup. Each takes --dry-run.',
  );
}

Promise.resolve(run()).catch((error) => {
  fail(error instanceof Error ? error.message : String(error), 'The stack trace is in detail.', {
    detail: error instanceof Error ? error.stack : null,
  });
});