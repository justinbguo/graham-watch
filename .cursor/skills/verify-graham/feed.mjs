import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const PHOTO_ORIGIN = 'http://127.0.0.1:8799';
const WEB_ORIGIN = 'http://127.0.0.1:8091';
const SEED_USER = '5eed0000-0000-4000-8000-000000000001';
const PRODUCTION_REF = 'hbxgxtbtefpyutyqafoi';
const LONG_MAKER =
  'Maison de la Montre Ancienne Extra Plate With Applied Breguet Numerals and a Fancy Lug';
const BRANDS = [
  'Omega',
  'Longines',
  'Patek Philippe',
  'Universal Geneve',
  'Jaeger-LeCoultre',
  'Vacheron Constantin',
  'Heuer',
];
const SHAPES = ['portrait', 'landscape', 'square', 'tiny', 'width'];
const VIEWPORTS = [
  { name: '1440x900', width: 1440, height: 900, columns: 4 },
  { name: '1280x720', width: 1280, height: 720, columns: 4 },
  { name: '390x844', width: 390, height: 844, columns: 2 },
];
const ZONE = 'America/Los_Angeles';
const BLOCKERS = ['Continue with email', 'Log in or create an account', 'What should we show you first'];
const SIGN_IN = /log in|sign in|create an account|continue with email/i;
const VIEW_SWITCH = /^(?:New arrivals|Existing stock)$/;

export const CONTRACT = {
  testIds: {
    'feed-list': 'Scroll container for the one Pacific-day grid.',
    'feed-day': 'Heading. Today (Mon D), Yesterday (Mon D), or Weekday, Mon D. Add , YYYY when that Pacific year is not the current one.',
    'feed-refresh': 'On the first day heading. Catalog refreshed today, yesterday, or a date, at a Pacific time. Absent when no successful refresh is stored.',
    'feed-card': 'Link. data-listing-id is the listing id. href is listings.source_url. target is _blank.',
    'feed-card-dealer': 'The shop name, right of the maker. dealer-icon sits to its left when the shop has a logo.',
    'dealer-icon': 'The shop logo. Absent when dealers.logo_url is null. The feed fixture shops have no logo.',
    'filter-rail': 'Side filters at 1024 wide and up. Below that, filter-open opens the same panel as a sheet.',
    'filter-dealers-<id>': 'Shop choice. Pressing it narrows New to that shop.',
    'feed-card-photo': 'img at the card width, height following the file. No object-fit and no render parameters. A card_path is a public WebP object. The fixture leaves card_path null.',
    'feed-card-maker': 'Maker.',
    'feed-card-reference': 'Reference, or the model when reference is null.',
    'feed-card-year': 'Year. Omit the node when year is null.',
    'feed-card-price': 'Price. Dollars from price_usd_cents, otherwise the shop amount and currency.',
    'feed-card-save': 'Button on the card. Saves that watch and does not open the dealer page.',
  },
  labels: ['Today', 'Yesterday', 'Tuesday, Nov 10'],
  absent: ['New arrivals', 'Existing stock', 'Log in or create an account', 'Continue with email'],
};

function feedUuid(n) {
  return `f11d0000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
}

function pacificParts(date) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: ZONE,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(date);
  return Object.fromEntries(parts.filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]));
}

function pacificIso(daysAgo, hour, minute) {
  const today = pacificParts(new Date());
  const guess = new Date(Date.UTC(Number(today.year), Number(today.month) - 1, Number(today.day) - daysAgo, hour, minute, 0));
  const got = pacificParts(guess);
  const gotUtc = Date.UTC(Number(got.year), Number(got.month) - 1, Number(got.day), Number(got.hour), Number(got.minute), 0);
  return new Date(guess.getTime() - (gotUtc - guess.getTime())).toISOString();
}

function pacificStamp(daysAgo, shopIndex, tie) {
  let minute = 59 - tie * 3 - shopIndex;
  let hour = 16;
  while (minute < 0) {
    minute += 60;
    hour -= 1;
  }
  return pacificIso(daysAgo, hour, minute);
}

function pacificDate(iso) {
  const parts = pacificParts(new Date(iso));
  return { year: Number(parts.year), month: Number(parts.month), day: Number(parts.day) };
}

function dateKey(date) {
  return `${date.year}-${String(date.month).padStart(2, '0')}-${String(date.day).padStart(2, '0')}`;
}

function shiftDate(date, delta) {
  const utc = new Date(Date.UTC(date.year, date.month - 1, date.day + delta));
  return { year: utc.getUTCFullYear(), month: utc.getUTCMonth() + 1, day: utc.getUTCDate() };
}

function monthDay(day) {
  const instant = new Date(Date.UTC(day.year, day.month - 1, day.day));
  const month = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short' }).format(instant);
  return `${month} ${day.day}`;
}

function headingFor(iso, now = new Date()) {
  const day = pacificDate(iso);
  const today = pacificDate(now.toISOString());
  const date = monthDay(day);
  if (dateKey(day) === dateKey(today)) return `Today (${date})`;
  if (dateKey(day) === dateKey(shiftDate(today, -1))) return `Yesterday (${date})`;
  const instant = new Date(Date.UTC(day.year, day.month - 1, day.day));
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'long' }).format(instant);
  const label = `${weekday}, ${date}`;
  return day.year === today.year ? label : `${label}, ${day.year}`;
}

function parseHeading(text, now = new Date()) {
  const today = pacificDate(now.toISOString());
  if (text.startsWith('Today (')) return today;
  if (text.startsWith('Yesterday (')) return shiftDate(today, -1);
  const match = /^[A-Z][a-z]+, ([A-Z][a-z]{2}) (\d{1,2})(?:, (\d{4}))?$/.exec(text);
  if (!match) return null;
  const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'].indexOf(match[1]) + 1;
  if (!month) return null;
  return { year: match[3] ? Number(match[3]) : today.year, month, day: Number(match[2]) };
}

function photoUrl(shape) {
  if (shape === 'width') return `${PHOTO_ORIGIN}/photos/portrait.png?width=640`;
  return `${PHOTO_ORIGIN}/photos/${shape}.png`;
}

const SHOPS = [
  { key: 'north', id: feedUuid(1), name: 'North Bench', website: 'https://feed-north.graham.test', permission: 'approved' },
  { key: 'east', id: feedUuid(2), name: 'East Bench', website: 'https://feed-east.graham.test', permission: 'approved' },
  { key: 'west', id: feedUuid(3), name: 'West Bench', website: 'https://feed-west.graham.test', permission: 'approved' },
  { key: 'held', id: feedUuid(4), name: 'Held Bench', website: 'https://feed-held.graham.test', permission: 'pending' },
];

function slots() {
  const rows = [];
  const add = (shop, daysAgo, count) => {
    for (let tie = 0; tie < count; tie += 1) rows.push({ shop, daysAgo, tie });
  };
  for (let day = 0; day < 30; day += 1) add('north', day, 4);
  for (let day = 0; day < 25; day += 1) add('east', day, 4);
  add('west', 2, 24);
  add('west', 1, 2);
  add('west', 0, 2);
  return rows;
}

function listingFrom(slot, index) {
  const id = feedUuid(0x1000 + index);
  const shopIndex = SHOPS.findIndex((shop) => shop.key === slot.shop);
  return {
    id,
    dealer_id: SHOPS.find((shop) => shop.key === slot.shop).id,
    source_url: `${PHOTO_ORIGIN}/watches/${id}`,
    brand: BRANDS[index % BRANDS.length],
    model: 'Sector',
    reference: `F-${index}`,
    year: 1950 + (index % 31),
    case_size_mm: index % 17 === 0 ? null : 36,
    price_cents: 180000 + index * 100,
    currency: 'USD',
    description: 'Feed proof watch.',
    status: 'active',
    created_at: pacificStamp(slot.daysAgo, shopIndex, slot.tie),
    sold_at: null,
    shop: slot.shop,
    daysAgo: slot.daysAgo,
    tie: slot.tie,
    shape: SHAPES[index % SHAPES.length],
  };
}

function hiddenListing(id, shopKey, extra) {
  return {
    id,
    dealer_id: SHOPS.find((shop) => shop.key === shopKey).id,
    source_url: `${PHOTO_ORIGIN}/watches/${id}`,
    brand: 'Omega',
    model: 'Sector',
    reference: shopKey === 'held' ? 'HELD-1' : 'SOLD-1',
    year: 1960,
    case_size_mm: 36,
    price_cents: 100000,
    currency: 'USD',
    description: 'Feed proof watch.',
    status: 'active',
    created_at: pacificIso(3, 12, 0),
    sold_at: null,
    shop: shopKey,
    shape: 'square',
    ...extra,
  };
}

export function buildFeed() {
  if (LONG_MAKER.length <= 80) throw new Error('The long maker string is 80 characters or shorter.');
  const planned = slots().map(listingFrom);
  const edge = (shop, daysAgo, tie) => planned.find((row) => row.shop === shop && row.daysAgo === daysAgo && row.tie === tie);
  const jpy = edge('north', 0, 0);
  jpy.currency = 'JPY';
  jpy.price_cents = 12800000;
  const eur = edge('north', 0, 1);
  eur.currency = 'EUR';
  eur.price_cents = 240000;
  const undated = edge('north', 0, 2);
  undated.year = null;
  const noReference = edge('north', 0, 3);
  noReference.reference = null;
  noReference.model = 'Calatrava';
  const longMaker = edge('east', 0, 0);
  longMaker.brand = LONG_MAKER;
  const sold = hiddenListing(feedUuid(0x1f00), 'north', { sold_at: new Date().toISOString(), model: 'Sold Sector' });
  const held = hiddenListing(feedUuid(0x1f01), 'held', { model: 'Held Sector' });
  const onePhoto = hiddenListing(feedUuid(0x1f10), 'north', {
    model: 'One Photo',
    reference: 'ONE-PHOTO',
    created_at: pacificIso(0, 17, 0),
    shape: 'portrait',
  });
  const zeroPhoto = hiddenListing(feedUuid(0x1f11), 'north', {
    model: 'Zero Photo',
    reference: 'ZERO-PHOTO',
    created_at: pacificIso(0, 17, 1),
  });
  const all = [...planned, sold, held, onePhoto, zeroPhoto];
  const photos = all.flatMap((row, listingIndex) => {
    if (row.id === zeroPhoto.id) return [];
    const urls = row.id === onePhoto.id
      ? [photoUrl(row.shape)]
      : [photoUrl(row.shape), photoUrl('square'), photoUrl('square')];
    return urls.map((source_url, position) => ({
      id: feedUuid(0x80000 + listingIndex * 3 + position),
      listing_id: row.id,
      position,
      source_url,
      storage_path: null,
    }));
  });
  const days = new Set(planned.filter((row) => row.shop === 'north').map((row) => row.daysAgo));
  const burst = planned.filter((row) => row.shop === 'west' && row.daysAgo === 2).length;
  if (planned.length < 240 || days.size < 30 || burst < 20 || new Set(planned.map((row) => row.dealer_id)).size < 3) {
    throw new Error('The feed plan is smaller than the catalogue the check needs.');
  }
  const byDay = new Map();
  for (const row of planned) {
    const key = dateKey(pacificDate(row.created_at));
    if (!byDay.has(key)) byDay.set(key, []);
    byDay.get(key).push(row);
  }
  const mixed = [...byDay.values()].filter((rows) => new Set(rows.map((row) => row.dealer_id)).size >= 3);
  if (!mixed.length) throw new Error('No Pacific day contains three shops.');
  for (const rows of mixed) {
    const grouped = [...rows].sort(shopSort);
    const byTime = [...rows].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || (a.id < b.id ? 1 : -1));
    if (grouped.every((row, index) => row.id === byTime[index].id)) {
      throw new Error('Shop times on a shared Pacific day are not interleaved.');
    }
  }
  const column = ({ shop, daysAgo, tie, shape, ...row }) => row;
  return {
    shops: SHOPS,
    listings: all.map(column),
    onDeck: [...planned, onePhoto].map(column),
    photos,
    edges: {
      jpy: jpy.id,
      eur: eur.id,
      undated: undated.id,
      noReference: noReference.id,
      longMaker: longMaker.id,
      onePhoto: onePhoto.id,
    },
    hidden: { sold: sold.id, unapproved: held.id, zeroPhoto: zeroPhoto.id },
    shapes: [...new Set(planned.map((row) => row.shape))],
  };
}

async function upsert(deps, status, table, rows) {
  for (let i = 0; i < rows.length; i += 100) {
    const result = await deps.api(status.url, `/rest/v1/${table}?on_conflict=id`, {
      key: status.serviceKey,
      method: 'POST',
      body: rows.slice(i, i + 100),
      prefer: 'resolution=merge-duplicates,return=minimal',
    });
    if (!result.ok) {
      deps.fail(`Could not upsert ${table}.`, 'The service role writes the local feed fixture.', {
        status: result.status,
        body: result.body,
      });
    }
  }
}

async function profileId(deps, status) {
  const seeded = await deps.api(status.url, `/rest/v1/profiles?select=id&id=eq.${SEED_USER}`, {
    key: status.serviceKey,
  });
  const id = seeded.body?.[0]?.id;
  if (id) return id;
  const any = await deps.api(status.url, '/rest/v1/profiles?select=id&limit=1', { key: status.serviceKey });
  const fallback = any.body?.[0]?.id;
  if (!fallback) {
    deps.fail('The local stack has no profile to own the feed shops.', 'Run up so the local seed account exists.');
  }
  return fallback;
}

function listenPid(port) {
  const result = spawnSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], { encoding: 'utf8' });
  if (result.status !== 0) return null;
  return result.stdout.trim().split('\n').filter(Boolean)[0] ?? null;
}

async function photoReady() {
  try {
    const response = await fetch(`${PHOTO_ORIGIN}/photos/portrait.png?width=64`);
    if (!response.ok || response.headers.get('x-graham-feed-photo') !== 'portrait.png') return false;
    const bytes = Buffer.from(await response.arrayBuffer());
    return bytes.readUInt32BE(16) === 960 && bytes.readUInt32BE(20) === 1280;
  } catch {
    return false;
  }
}

async function ensurePhotoServer(deps) {
  if (await photoReady()) return;
  const pid = listenPid(8799);
  if (pid) {
    const command = spawnSync('ps', ['-p', pid, '-o', 'command='], { encoding: 'utf8' });
    const line = command.stdout?.trim() ?? '';
    if (!line.includes('shop-server.mjs')) {
      deps.fail('Port 8799 is not the feed photo server.', 'Stop the other listener and rerun seed-feed.', { pid, command: line });
    }
    try {
      process.kill(Number(pid), 'SIGTERM');
    } catch {
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  const child = spawn(process.execPath, [path.join(deps.skillDir, 'shop-server.mjs')], {
    detached: true,
    stdio: 'ignore',
  });
  child.unref();
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (await photoReady()) return;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  deps.fail(
    'The feed photo server did not answer.',
    'shop-server.mjs serves /photos/portrait.png on 127.0.0.1:8799. A width query must not change the pixel size.',
  );
}

async function seedFeed(deps) {
  const status = deps.requireStack();
  const feed = buildFeed();
  const owner = await profileId(deps, status);
  await ensurePhotoServer(deps);
  const dropped = await deps.api(status.url, '/rest/v1/fx_rates?currency=eq.EUR', {
    key: status.serviceKey,
    method: 'DELETE',
    prefer: 'return=minimal',
  });
  if (!dropped.ok && dropped.status !== 404) {
    deps.fail('Could not remove the EUR rate.', 'The EUR fixture needs price_usd_cents to stay null.', {
      status: dropped.status,
      body: dropped.body,
    });
  }
  await upsert(
    deps,
    status,
    'dealers',
    feed.shops.map((shop) => ({
      id: shop.id,
      name: shop.name,
      website: shop.website,
      permission: shop.permission,
      created_by: owner,
    })),
  );
  await upsert(
    deps,
    status,
    'listings',
    feed.listings.map((row) => ({ ...row, imported_by: owner })),
  );
  await upsert(deps, status, 'listing_photos', feed.photos);
  const refreshedAt = new Date().toISOString();
  const refreshRun = await deps.api(status.url, '/rest/v1/refresh_runs', {
    key: status.serviceKey,
    method: 'POST',
    body: {
      dealer_id: feed.shops[0].id,
      finished_at: refreshedAt,
      ok: true,
      skipped: false,
      found: feed.onDeck.length,
      published: feed.onDeck.length,
    },
    prefer: 'return=minimal',
  });
  if (!refreshRun.ok) {
    deps.fail('Could not store a successful refresh.', 'The first day heading reads catalogue_refreshed_at.', {
      status: refreshRun.status,
      body: refreshRun.body,
    });
  }
  const approved = feed.shops.filter((shop) => shop.permission === 'approved').map((shop) => shop.id).join(',');
  const visible = await deps.api(
    status.url,
    `/rest/v1/listings?select=id,currency,price_usd_cents,year,reference,brand&dealer_id=in.(${approved})`,
    { key: status.anonKey },
  );
  if (!visible.ok || !Array.isArray(visible.body)) {
    deps.fail('The anon key could not read the feed.', 'listing_on_deck is the guest predicate.', {
      status: visible.status,
      body: visible.body,
    });
  }
  const seen = new Set(visible.body.map((row) => row.id));
  if (seen.size !== feed.onDeck.length || feed.onDeck.some((row) => !seen.has(row.id))) {
    deps.fail('Anon does not see every on-deck feed listing.', 'Each fixture needs at least one photo, an approved shop, and listing_for_buyer.', {
      anon: seen.size,
      planned: feed.onDeck.length,
    });
  }
  if (seen.has(feed.hidden.sold) || seen.has(feed.hidden.unapproved) || seen.has(feed.hidden.zeroPhoto)) {
    deps.fail('A sold, unapproved, or photo-less listing is visible to anon.', 'Those rows are the negative cases.');
  }
  const eur = visible.body.find((row) => row.id === feed.edges.eur);
  if (!eur || eur.currency !== 'EUR' || eur.price_usd_cents !== null) {
    deps.fail('The EUR listing has a dollar price.', 'Delete the EUR fx_rates row before the insert so the trigger leaves price_usd_cents null.', {
      eur,
    });
  }
  const jpy = visible.body.find((row) => row.id === feed.edges.jpy);
  const undated = visible.body.find((row) => row.id === feed.edges.undated);
  const blankRef = visible.body.find((row) => row.id === feed.edges.noReference);
  const longMaker = visible.body.find((row) => row.id === feed.edges.longMaker);
  if (!jpy || jpy.currency !== 'JPY' || !undated || undated.year !== null || !blankRef || blankRef.reference !== null) {
    deps.fail('A feed edge row was not stored.', 'JPY, a null year, and a null reference are part of the fixture.', {
      jpy,
      undated,
      blankRef,
    });
  }
  if (!longMaker || longMaker.brand.length <= 80) {
    deps.fail('The long maker was shortened.', 'The card has to show a maker longer than 80 characters.', { longMaker });
  }
  return {
    shops: feed.shops.length,
    approvedShops: 3,
    onDeck: feed.onDeck.length,
    hidden: feed.hidden,
    edges: feed.edges,
    shapes: feed.shapes,
    photoOrigin: PHOTO_ORIGIN,
    eurUsdCents: eur.price_usd_cents,
    refreshedAt,
  };
}

export async function commandSeedFeed(deps) {
  if (deps.dryRun) {
    deps.ok({
      command: 'seed-feed',
      dryRun: true,
      onDeck: 249,
      approvedShops: 3,
      hidden: ['sold listing', 'pending shop'],
      photos: ['portrait 960x1280', 'landscape 1600x1067', 'square 1200x1200', 'tiny 240x180', 'portrait.png?width=640'],
    });
    return;
  }
  const summary = await seedFeed(deps);
  deps.ok({ command: 'seed-feed', ...summary });
}

function pointLocalApp(deps) {
  const envFile = path.join(deps.root, '.env.local');
  if (!existsSync(envFile)) {
    const pointed = spawnSync(process.execPath, ['scripts/env.mjs', 'local'], {
      cwd: deps.root,
      encoding: 'utf8',
    });
    if (pointed.status !== 0) {
      deps.fail('Could not point the app at the local stack.', 'Start the local stack, then rerun verify-feed. This does not touch the hosted project.', {
        detail: `${pointed.stdout ?? ''}\n${pointed.stderr ?? ''}`.slice(-1000),
      });
    }
  }
  const text = readFileSync(envFile, 'utf8');
  if (text.includes(PRODUCTION_REF)) {
    deps.fail('Refusing to export against the hosted project.', 'Verification is local only.');
  }
  const url = text.match(/EXPO_PUBLIC_SUPABASE_URL=(.*)/)?.[1]?.trim() ?? '';
  if (url && !url.includes('127.0.0.1') && !url.includes('localhost')) {
    deps.fail(`Refusing to export against ${url}.`, 'Verification is local only.');
  }
}

function readSlice() {
  const lists = [...document.querySelectorAll('[data-testid="feed-list"]')];
  const shown = lists.filter((node) => {
    for (let current = node; current; current = current.parentElement) {
      const style = getComputedStyle(current);
      if (style.display === 'none' || style.visibility === 'hidden' || current.getAttribute('aria-hidden') === 'true') {
        return false;
      }
    }
    const rect = node.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  });
  const root = shown.at(-1) ?? document;
  const nodes = [...root.querySelectorAll('[data-testid="feed-day"], [data-testid="feed-shop"], [data-testid="feed-card"]')];
  const rects = nodes.map((node) => node.getBoundingClientRect());
  let windowStart = 0;
  for (let index = 1; index < nodes.length; index += 1) {
    if (rects[index].top - Math.max(...rects.slice(0, index).map((rect) => rect.bottom)) > 200) {
      windowStart = index;
      break;
    }
  }
  return nodes.map((node, index) => {
    const pinned = index < windowStart;
    if (node.getAttribute('data-testid') === 'feed-day') {
      return { kind: 'day', text: node.textContent.trim(), pinned };
    }
    if (node.getAttribute('data-testid') === 'feed-shop') {
      return { kind: 'shop', text: node.getAttribute('aria-label') ?? '', pinned };
    }
    const photo = node.querySelector('[data-testid="feed-card-photo"]');
    const rect = photo ? photo.getBoundingClientRect() : null;
    const style = photo ? getComputedStyle(photo) : null;
    const textOf = (testId) => node.querySelector(`[data-testid="${testId}"]`)?.textContent?.trim() ?? '';
    const yearNode = node.querySelector('[data-testid="feed-card-year"]');
    return {
      kind: 'card',
      id: node.getAttribute('data-listing-id'),
      href: node.getAttribute('href'),
      target: node.getAttribute('target'),
      maker: textOf('feed-card-maker'),
      reference: textOf('feed-card-reference'),
      year: yearNode ? yearNode.textContent.trim() : null,
      yearPresent: Boolean(yearNode),
      price: textOf('feed-card-price'),
      dealer: textOf('feed-card-dealer'),
      text: node.innerText.replace(/\s+/g, ' ').trim(),
      photo: photo
        ? {
            naturalWidth: photo.naturalWidth,
            naturalHeight: photo.naturalHeight,
            width: rect.width,
            height: rect.height,
            objectFit: style.objectFit,
          }
        : null,
    };
  });
}

function readGrid() {
  const dialog = document.querySelector('[role="dialog"], [role="alertdialog"]');
  const heading = document.querySelector('[data-testid="feed-day"]');
  const headingRect = heading ? heading.getBoundingClientRect() : null;
  const schedule = document.querySelector('[data-testid="feed-refresh"]');
  return {
    shopHeadings: document.querySelectorAll('[data-testid="feed-shop"]').length,
    schedule: schedule ? schedule.textContent.replace(/\s+/g, ' ').trim() : '',
    cards: [...document.querySelectorAll('[data-testid="feed-card"]')].map((node) => {
      const rect = node.getBoundingClientRect();
      return { top: rect.top, left: rect.left, width: rect.width, height: rect.height };
    }),
    heading: heading ? { text: heading.textContent.trim(), top: headingRect.top, bottom: headingRect.bottom } : null,
    dialog: dialog ? dialog.innerText.slice(0, 240) : '',
    body: document.body.innerText.slice(0, 500),
    innerHeight: window.innerHeight,
  };
}

function firstRow(grid) {
  const visible = grid.cards.filter((card) => card.top >= 0 && card.top < grid.innerHeight && card.width > 0);
  if (!visible.length) return { count: 0, top: null };
  const top = Math.min(...visible.map((card) => card.top));
  return { count: visible.filter((card) => Math.abs(card.top - top) <= 8).length, top };
}

function readControls() {
  const nodes = [...document.querySelectorAll('button, a, input, [role="button"]')];
  return {
    labels: nodes
      .map((node) => (node.getAttribute('aria-label') || node.innerText || node.getAttribute('placeholder') || '').trim())
      .filter(Boolean)
      .slice(0, 120),
    dialog: Boolean(document.querySelector('[role="dialog"], [role="alertdialog"]')),
  };
}

function blocker(grid) {
  if (!grid) return '';
  if (grid.dialog) return `dialog: ${grid.dialog.replace(/\s+/g, ' ').trim()}`;
  const hit = BLOCKERS.find((phrase) => (grid.body ?? '').includes(phrase));
  return hit ? `covering text: ${hit}` : '';
}

function photoDelta(photo) {
  if (!photo?.naturalWidth || !photo.naturalHeight || !photo.width || !photo.height) return Number.POSITIVE_INFINITY;
  const natural = photo.naturalWidth / photo.naturalHeight;
  return Math.abs(photo.width / photo.height - natural) / natural;
}

function mergeHeadings(have, batch) {
  const next = [...have];
  for (const text of batch) {
    if (!next.includes(text)) next.push(text);
  }
  return next;
}

async function settlePhotos(page) {
  await page.evaluate(async (limit) => {
    const lists = [...document.querySelectorAll('[data-testid="feed-list"]')];
    const shown = lists.filter((node) => {
      for (let current = node; current; current = current.parentElement) {
        const style = getComputedStyle(current);
        if (style.display === 'none' || style.visibility === 'hidden' || current.getAttribute('aria-hidden') === 'true') {
          return false;
        }
      }
      const rect = node.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    });
    const root = shown.at(-1) ?? document;
    const photos = [...root.querySelectorAll('[data-testid="feed-card-photo"]')];
    await Promise.all(
      photos.map(
        (photo) =>
          new Promise((resolve) => {
            if (!(photo instanceof HTMLImageElement)) {
              resolve();
              return;
            }
            const tries = Number(photo.dataset.feedTries || '0');
            const finish = () => {
              photo.dataset.feedWaited = '1';
              requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
            };
            if (photo.dataset.feedWaited === '1') {
              resolve();
              return;
            }
            if (photo.complete && photo.naturalWidth > 0) {
              finish();
              return;
            }
            if (photo.complete) {
              photo.dataset.feedWaited = '1';
              resolve();
              return;
            }
            photo.dataset.feedTries = String(tries + 1);
            photo.addEventListener('load', finish, { once: true });
            photo.addEventListener('error', () => {
              photo.dataset.feedWaited = '1';
              resolve();
            }, { once: true });
            setTimeout(() => resolve(), limit);
          }),
      ),
    );
  }, 4000);
}

async function harvest(page) {
  await page.evaluate(() => {
    const list = document.querySelector('[data-testid="feed-list"]');
    if (list) list.scrollTop = 0;
    window.scrollTo(0, 0);
  });
  const seen = new Map();
  let headings = [];
  let currentDay = null;
  let currentShop = null;
  const sweep = async (limit) => {
  let idle = 0;
  for (let step = 0; step < 240 && seen.size < limit; step += 1) {
    await settlePhotos(page);
    const batch = await page.evaluate(readSlice);
    const batchHeadings = [];
    let added = 0;
    for (const item of batch) {
      if (item.kind === 'day') {
        batchHeadings.push(item.text);
        if (item.pinned) continue;
        currentDay = item.text;
        currentShop = null;
        continue;
      }
      if (item.kind === 'shop') {
        if (!item.pinned) currentShop = item.text;
        continue;
      }
      const key = item.id || `missing-${seen.size}`;
      const stored = seen.get(key);
      if (!stored) {
        seen.set(key, { ...item, dayHeading: currentDay, shopHeading: currentShop });
        added += 1;
      } else if (photoDelta(item.photo) < photoDelta(stored.photo)) {
        seen.set(key, { ...stored, photo: item.photo });
      }
    }
    headings = mergeHeadings(headings, batchHeadings);
    const moved = await page.evaluate(() => {
      const list = document.querySelector('[data-testid="feed-list"]');
      const scrollingList = list && list.scrollHeight > list.clientHeight + 8;
      const before = scrollingList ? list.scrollTop : window.scrollY;
      if (scrollingList) list.scrollTop += 220;
      else window.scrollBy(0, 220);
      const after = scrollingList ? list.scrollTop : window.scrollY;
      return after > before + 1;
    });
    idle = added === 0 && !moved ? idle + 1 : 0;
    if (idle >= 2) break;
    await page.waitForTimeout(40);
  }
  };
  await sweep(280);
  if ([...seen.values()].some((card) => !card.photo?.naturalWidth || !card.photo?.naturalHeight)) {
    await page.evaluate(() => {
      const list = document.querySelector('[data-testid="feed-list"]');
      if (list) list.scrollTop = 0;
      window.scrollTo(0, 0);
    });
    await sweep(Number.POSITIVE_INFINITY);
  }
  return { cards: [...seen.values()], headings };
}

async function readClick(page) {
  const card = page.locator('[data-testid="feed-card"]').first();
  if ((await card.count()) === 0) return { popup: false, landed: '', href: '' };
  const href = (await card.getAttribute('href')) ?? '';
  const popupPromise = page.context().waitForEvent('page', { timeout: 4000 }).catch(() => null);
  await card.click();
  const popup = await popupPromise;
  if (popup) await popup.waitForLoadState('domcontentloaded').catch(() => undefined);
  const landed = popup ? popup.url() : page.url();
  if (popup) await popup.close().catch(() => undefined);
  return { popup: Boolean(popup), landed, href };
}

async function readFilter(page, origin) {
  await page.goto(`${origin}/`, { waitUntil: 'domcontentloaded' });
  await page.getByTestId('feed-card').first().waitFor({ state: 'visible', timeout: 8000 });
  const sheet = page.getByTestId('filter-open');
  const sheeted = (await sheet.count()) > 0;
  if (sheeted) await sheet.click();
  const choice = page.locator('[data-testid^="filter-dealers-"]').first();
  await choice.waitFor({ state: 'visible', timeout: 8000 });
  const dealerId = (await choice.getAttribute('data-testid')).replace('filter-dealers-', '');
  await choice.click();
  if (sheeted) await page.getByTestId('filter-done').click();
  await page.waitForFunction(
    () => {
      const names = [...document.querySelectorAll('[data-testid="feed-card-dealer"]')].map((node) => node.textContent.trim());
      return names.length > 0 && new Set(names).size === 1;
    },
    { timeout: 8000 },
  ).catch(() => undefined);
  const names = await page.$$eval('[data-testid="feed-card-dealer"]', (nodes) => [...new Set(nodes.map((node) => node.textContent.trim()))]);
  const cards = await page.getByTestId('feed-card').count();
  return { dealerId, names, cards, sheeted };
}

async function readProbe(page, origin) {
  const probe = await page.context().newPage();
  try {
    await probe.goto(`${origin}/listing/feed-probe`, { waitUntil: 'domcontentloaded' });
    await probe
      .waitForFunction(() => (document.querySelector('#root')?.innerText ?? '').trim().length > 0, { timeout: 8000 })
      .catch(() => undefined);
    return (await probe.locator('body').innerText().catch(() => '')).slice(0, 400);
  } finally {
    await probe.close();
  }
}

async function readWishlist(page, origin) {
  await page.evaluate(() => {
    const list = document.querySelector('[data-testid="feed-list"]');
    if (list) list.scrollTop = 0;
    window.scrollTo(0, 0);
  });
  const saves = page.locator('[data-testid="feed-card-save"]');
  const saveCount = await saves.count();
  if (saveCount < 2) return { error: `found ${saveCount} save controls`, expected: [], ids: [], headings: [] };
  const cards = page.locator('[data-testid="feed-card"]');
  const saved = [];
  for (let index = 0; index < 2; index += 1) {
    const id = await cards.nth(index).getAttribute('data-listing-id');
    saved.push(id);
    const here = page.url();
    const popupPromise = page.context().waitForEvent('page', { timeout: 1200 }).catch(() => null);
    await saves.nth(index).click();
    const popup = await popupPromise;
    if (popup) {
      const landed = popup.url();
      await popup.close().catch(() => undefined);
      return { error: `save opened ${landed}`, expected: saved, ids: [], headings: [] };
    }
    if (page.url() !== here || !page.url().startsWith(origin)) {
      return { error: `save navigated to ${page.url()}`, expected: saved, ids: [], headings: [] };
    }
    await saves
      .nth(index)
      .waitFor({ state: 'visible', timeout: 2000 })
      .catch(() => undefined);
  }
  const expected = [saved[1], saved[0]];
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page
    .getByTestId('feed-card')
    .first()
    .waitFor({ state: 'visible', timeout: 8000 })
    .catch(() => undefined);
  const wishlist = page.getByRole('tab', { name: /Wishlist/ }).or(page.getByRole('link', { name: /Wishlist/ }));
  if ((await wishlist.count()) === 0) return { error: 'no Wishlist tab', expected, ids: [], headings: [] };
  await wishlist.first().click();
  let slice = [];
  let selected = false;
  for (let attempt = 0; attempt < 16; attempt += 1) {
    selected = await page.evaluate(() => {
      const tab = [...document.querySelectorAll('[role="tab"]')].find((node) =>
        (node.getAttribute('aria-label') || '').includes('Wishlist'),
      );
      return tab?.getAttribute('aria-selected') === 'true';
    });
    slice = await page.evaluate(readSlice);
    const days = slice.filter((item) => item.kind === 'day').length;
    if (selected && days === 0) break;
    await page.waitForTimeout(250);
  }
  return {
    error: selected ? '' : 'Wishlist tab did not become selected',
    expected,
    ids: slice.filter((item) => item.kind === 'card').map((item) => item.id),
    headings: [...new Set(slice.filter((item) => item.kind === 'day').map((item) => item.text))],
    shops: slice.filter((item) => item.kind === 'shop').map((item) => item.text),
    dealers: slice.filter((item) => item.kind === 'card').map((item) => item.dealer),
  };
}

async function driveViewport(browser, viewport, shotFile, origin) {
  const imageRequests = [];
  const rpcRequests = [];
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: 1,
    locale: 'en-US',
    timezoneId: ZONE,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  page.on('request', (request) => {
    const url = request.url();
    if (request.resourceType() === 'image' || /\.(png|jpe?g|webp|gif|avif)(\?|$)/i.test(url)) imageRequests.push(url);
    if (/rank_buy_feed|latest_catalogue_batch|buyer_taste|\/rpc\/[^/?]*taste/i.test(url)) rpcRequests.push(url);
  });
  const view = {
    name: viewport.name,
    width: viewport.width,
    height: viewport.height,
    columns: viewport.columns,
    screenshot: shotFile,
    dpr: 1,
    grid: { cards: [], heading: null, dialog: '', body: '', innerHeight: viewport.height },
    cards: [],
    headings: [],
    controls: { labels: [], dialog: false },
    imageRequests,
    rpcRequests,
    click: null,
    probeText: '',
    wishlist: null,
    filter: null,
    error: '',
  };
  try {
    await page.goto(`${origin}/`, { waitUntil: 'domcontentloaded' });
    await Promise.race([
      page.getByTestId('feed-card').first().waitFor({ state: 'visible', timeout: 8000 }),
      page.getByRole('button', { name: 'Continue with email' }).waitFor({ state: 'visible', timeout: 8000 }),
      page.getByRole('button', { name: 'Log in or create an account' }).waitFor({ state: 'visible', timeout: 8000 }),
    ]).catch(() => undefined);
    await page.getByTestId('feed-refresh').waitFor({ state: 'visible', timeout: 8000 }).catch(() => undefined);
    await page.waitForTimeout(400);
    view.dpr = await page.evaluate(() => window.devicePixelRatio);
    view.grid = await page.evaluate(readGrid);
    view.controls = await page.evaluate(readControls);
    mkdirSync(path.dirname(shotFile), { recursive: true });
    await page.screenshot({ path: shotFile, fullPage: false });
    const scrolled = await harvest(page);
    view.cards = scrolled.cards;
    view.headings = scrolled.headings;
    const later = await page.evaluate(readControls);
    view.controls = {
      labels: [...new Set([...view.controls.labels, ...later.labels])],
      dialog: view.controls.dialog || later.dialog,
    };
    view.click = await readClick(page);
    view.probeText = await readProbe(page, origin);
    view.wishlist = await readWishlist(page, origin);
    view.filter = await readFilter(page, origin);
  } catch (error) {
    view.error = error instanceof Error ? error.message : String(error);
    await page.screenshot({ path: shotFile, fullPage: false }).catch(() => undefined);
  } finally {
    await context.close();
  }
  return view;
}

function forbiddenParam(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  for (const [key, value] of url.searchParams) {
    const name = key.toLowerCase();
    const token = value.toLowerCase();
    if (name === 'height' || name === 'h' || name === 'crop' || name === 'fit') return `${key}=${value}`;
    if ((name === 'resize' || name === 'mode') && /cover|crop/.test(token)) return `${key}=${value}`;
  }
  return null;
}

function shopSort(a, b) {
  const day = dateKey(pacificDate(b.created_at)).localeCompare(dateKey(pacificDate(a.created_at)));
  if (day !== 0) return day;
  if (a.dealer_id !== b.dealer_id) return a.dealer_id < b.dealer_id ? -1 : 1;
  const time = Date.parse(b.created_at) - Date.parse(a.created_at);
  if (time !== 0) return time;
  if (a.id === b.id) return 0;
  return a.id < b.id ? 1 : -1;
}

function checkOneList(views, db) {
  const examples = [];
  for (const view of views) {
    const labels = view.controls?.labels ?? [];
    for (const label of labels) {
      const oneLine = label.replace(/\s+/g, ' ').trim();
      if (SIGN_IN.test(oneLine)) examples.push(`${view.name}: sign-in control ${JSON.stringify(oneLine.slice(0, 80))}`);
      if (VIEW_SWITCH.test(oneLine)) examples.push(`${view.name}: view switch ${JSON.stringify(oneLine)}`);
    }
    if (view.controls?.dialog || view.grid?.dialog) examples.push(`${view.name}: a sheet is open`);
    const headings = view.headings ?? [];
    if (!headings.length) examples.push(`${view.name}: no day headings`);
    const dates = headings.map((text) => parseHeading(text));
    for (let index = 0; index < headings.length; index += 1) {
      if (!dates[index]) examples.push(`${view.name}: heading ${JSON.stringify(headings[index])} is not a Pacific day`);
      else if (index > 0 && dates[index - 1] && dateKey(dates[index]) >= dateKey(dates[index - 1])) {
        examples.push(`${view.name}: ${headings[index]} is not after ${headings[index - 1]}`);
      }
    }
    for (const card of view.cards) {
      if (examples.length >= 12) break;
      const row = db.get(card.id);
      if (!row) continue;
      const expected = headingFor(row.created_at);
      if (card.dayHeading !== expected) {
        examples.push(`${view.name}: ${card.id} is under ${JSON.stringify(card.dayHeading)}, its Pacific day is ${expected}`);
      }
    }
  }
  return { n: 6, name: 'one-list', status: examples.length ? 'FAIL' : 'PASS', examples: examples.slice(0, 12) };
}

function checkGrid(views) {
  const examples = [];
  for (const view of views) {
    const row = firstRow(view.grid);
    const cover = blocker(view.grid);
    if (cover) examples.push(`${view.name}: ${cover}`);
    if (view.error) examples.push(`${view.name}: ${view.error}`);
    if (view.grid.shopHeadings) examples.push(`${view.name}: a shop heading is on the grid`);
    if (!view.grid.heading) examples.push(`${view.name}: no feed-day heading`);
    else if (!view.grid.heading.text.startsWith('Today (')) examples.push(`${view.name}: first heading is ${JSON.stringify(view.grid.heading.text)}`);
    else if (row.top != null && view.grid.heading.top >= row.top) examples.push(`${view.name}: the day heading is not above the first row`);
    else if (!/^Catalog refreshed today at \d{1,2}:\d{2} [AP]M PT$/.test(view.grid.schedule)) {
      examples.push(`${view.name}: refresh line is ${JSON.stringify(view.grid.schedule)}`);
    }
    if (row.count !== view.columns) examples.push(`${view.name}: first row has ${row.count} cards, expected ${view.columns}`);
  }
  return { n: 1, name: 'first-paint-grid', status: examples.length ? 'FAIL' : 'PASS', examples };
}

function stated(value) {
  if (value == null) return null;
  const trimmed = String(value).trim();
  if (!trimmed) return null;
  if (/^\/?null$/i.test(trimmed) || /^(?:undefined|nil)$/i.test(trimmed)) return null;
  if (/^[\s./]+$/.test(trimmed)) return null;
  return trimmed;
}

function checkFields(views, db, hidden) {
  const examples = [];
  const hiddenIds = new Set([hidden.sold, hidden.unapproved]);
  for (const view of views) {
    if (view.cards.length < 200) examples.push(`${view.name}: ${view.cards.length} cards, need at least 200`);
    for (const card of view.cards) {
      if (examples.length >= 12) break;
      if (hiddenIds.has(card.id)) examples.push(`${view.name}: hidden listing ${card.id} is on screen`);
      const row = db.get(card.id);
      if (!row) {
        examples.push(`${view.name}: card ${card.id || '(no id)'} is not a stored listing`);
        continue;
      }
      if (!String(card.maker ?? '').includes(row.brand)) examples.push(`${view.name}: ${card.id} maker does not include ${row.brand}`);
      const line = stated(row.reference) ?? stated(row.model);
      if (line && !String(card.reference ?? '').includes(line)) {
        examples.push(`${view.name}: ${card.id} reference line is ${JSON.stringify(card.reference)}, stored ${JSON.stringify(line)}`);
      } else if (!line && String(card.reference ?? '').trim()) {
        examples.push(`${view.name}: ${card.id} shows ${JSON.stringify(card.reference)} with no stored reference or model`);
      }
      if (row.year == null) {
        if (card.yearPresent) examples.push(`${view.name}: ${card.id} shows a year`);
      } else if (!String(card.year ?? '').includes(String(row.year))) {
        examples.push(`${view.name}: ${card.id} year is ${JSON.stringify(card.year)}`);
      }
      const price = String(card.price ?? '').trim();
      if (!price) examples.push(`${view.name}: ${card.id} has no price`);
      else if (row.price_cents != null && !/\d/.test(price)) {
        examples.push(`${view.name}: ${card.id} price is ${JSON.stringify(price)} for ${row.price_cents} cents`);
      }
    }
  }
  return { n: 2, name: 'card-fields', status: examples.length ? 'FAIL' : 'PASS', examples: examples.slice(0, 12) };
}

function checkPhotos(views) {
  const examples = [];
  let seen = 0;
  for (const view of views) {
    for (const card of view.cards) {
      seen += 1;
      if (examples.length >= 8) break;
      const photo = card.photo;
      if (!photo?.naturalWidth || !photo.naturalHeight || !photo.width || !photo.height) {
        examples.push(`${view.name}: ${card.id} photo is missing or not loaded`);
        continue;
      }
      const natural = photo.naturalWidth / photo.naturalHeight;
      const rendered = photo.width / photo.height;
      const delta = Math.abs(rendered - natural) / natural;
      if (delta > 0.01) {
        examples.push(
          `${view.name}: ${card.id} box ${Math.round(photo.width)}x${Math.round(photo.height)} vs natural ${photo.naturalWidth}x${photo.naturalHeight} (${(delta * 100).toFixed(1)}%, object-fit ${photo.objectFit})`,
        );
      }
      const dpr = view.dpr || 1;
      if (photo.width * dpr > photo.naturalWidth + 1 || photo.height * dpr > photo.naturalHeight + 1) {
        examples.push(
          `${view.name}: ${card.id} is drawn larger than the file (${Math.round(photo.width)}x${Math.round(photo.height)} css, natural ${photo.naturalWidth}x${photo.naturalHeight})`,
        );
      }
    }
  }
  if (seen === 0) examples.push('no feed photo was rendered');
  return { n: 3, name: 'photo-uncropped', status: examples.length ? 'FAIL' : 'PASS', examples };
}

function checkPhotoUrls(views) {
  const urls = [...new Set(views.flatMap((view) => view.imageRequests))];
  const examples = [];
  for (const url of urls) {
    const bad = forbiddenParam(url);
    if (bad) examples.push(`${url} (${bad})`);
    if (examples.length >= 8) break;
  }
  const raw = urls.some(
    (url) => url.includes(`${PHOTO_ORIGIN}/photos/`) && !/[?&](?:width|height|quality|resize)=/i.test(url),
  );
  if (!raw) examples.push('no raw local feed photo was requested');
  const resized = urls.find(
    (url) =>
      url.includes(`${PHOTO_ORIGIN}/photos/`) &&
      /[?&](?:width|height|quality|resize)=/i.test(url) &&
      !url.includes('/photos/portrait.png?width=640'),
  );
  if (resized) examples.push(`${resized} (the app asked for a resized file)`);
  return { n: 4, name: 'photo-request-params', status: examples.length ? 'FAIL' : 'PASS', examples };
}

function checkOpen(views) {
  const examples = [];
  for (const view of views) {
    if (!view?.probeText.includes('This page is not on Graham.')) {
      examples.push(`${view.name}: GET /listing/feed-probe is still a listing route`);
    }
    if (!view?.click?.popup) {
      examples.push(
        `${view.name}: ${view?.click ? `click stayed on ${view.click.landed || view.click.href || 'the feed'}` : 'no card to click'}`,
      );
    } else if (view.click.landed.includes('/listing/')) examples.push(`${view.name}: click opened ${view.click.landed}`);
    else if (view.click.href && view.click.landed.replace(/\/$/, '') !== view.click.href.replace(/\/$/, '')) {
      examples.push(`${view.name}: click opened ${view.click.landed}, href ${view.click.href}`);
    }
  }
  return { n: 5, name: 'opens-dealer-page', status: examples.length ? 'FAIL' : 'PASS', examples };
}

function checkShopOrder(views, db, names) {
  const banned = [...new Set(views.flatMap((view) => view.rpcRequests))];
  const examples = banned.slice(0, 5);
  for (const view of views) {
    const ids = (view.cards ?? []).map((card) => card.id).filter(Boolean);
    if (ids.length < 2) {
      examples.push(`${view.name}: not enough cards to check shop order`);
      continue;
    }
    const missing = ids.find((id) => !db.has(id));
    if (missing) {
      examples.push(`${view.name}: ${missing} has no stored shop`);
      continue;
    }
    const sorted = [...ids].sort((a, b) => shopSort(db.get(a), db.get(b)));
    const index = ids.findIndex((id, place) => id !== sorted[place]);
    if (index !== -1) {
      const saw = db.get(ids[index]);
      const want = db.get(sorted[index]);
      examples.push(
        `${view.name} position ${index}: saw ${names.get(saw.dealer_id) ?? saw.dealer_id} ${ids[index]}, shop order wants ${names.get(want.dealer_id) ?? want.dealer_id} ${sorted[index]}`,
      );
    }
    let currentDay = null;
    let seenShops = new Set();
    let lastShop = null;
    for (const id of ids) {
      const row = db.get(id);
      const day = dateKey(pacificDate(row.created_at));
      if (day !== currentDay) {
        currentDay = day;
        seenShops = new Set();
        lastShop = null;
      }
      if (row.dealer_id === lastShop) continue;
      if (seenShops.has(row.dealer_id)) {
        examples.push(`${view.name} ${day}: ${names.get(row.dealer_id) ?? row.dealer_id} starts a second run`);
      }
      if (lastShop && row.dealer_id < lastShop) {
        examples.push(`${view.name} ${day}: ${names.get(row.dealer_id) ?? row.dealer_id} is before ${names.get(lastShop) ?? lastShop}`);
      }
      seenShops.add(row.dealer_id);
      lastShop = row.dealer_id;
    }
    for (const card of view.cards) {
      if (examples.length >= 12) break;
      const name = names.get(db.get(card.id)?.dealer_id);
      if (!name) continue;
      if (card.dealer !== name) examples.push(`${view.name}: ${card.id} shows shop ${JSON.stringify(card.dealer)}, stored ${JSON.stringify(name)}`);
      if (card.shopHeading) examples.push(`${view.name}: ${card.id} is under a shop heading`);
    }
  }
  return { n: 7, name: 'shop-order', status: examples.length ? 'FAIL' : 'PASS', examples: examples.slice(0, 12) };
}

function checkFilter(views, names) {
  const examples = [];
  for (const view of views) {
    const picked = view.filter;
    if (!picked) {
      examples.push(`${view.name}: the shop filter was not driven`);
      continue;
    }
    const want = names.get(picked.dealerId);
    if (!picked.cards) examples.push(`${view.name}: the shop filter left no cards`);
    if (want && (picked.names.length !== 1 || picked.names[0] !== want)) {
      examples.push(`${view.name}: picking ${want} shows ${JSON.stringify(picked.names)}`);
    }
    const narrow = view.width < 1024;
    if (narrow !== picked.sheeted) examples.push(`${view.name}: ${narrow ? 'no filter button' : 'a filter button instead of the side rail'}`);
  }
  return { n: 9, name: 'filter', status: examples.length ? 'FAIL' : 'PASS', examples };
}

function checkWishlist(views) {
  const examples = [];
  for (const view of views) {
    const saved = view.wishlist;
    if (!saved) {
      examples.push(`${view.name}: wishlist was not checked`);
      continue;
    }
    if (saved.error) examples.push(`${view.name}: ${saved.error}`);
    if (saved.error === 'Wishlist tab did not become selected') continue;
    if (saved.headings?.length) examples.push(`${view.name}: wishlist has day headings ${saved.headings.join(', ')}`);
    if (saved.shops?.length) examples.push(`${view.name}: wishlist has shop headings ${saved.shops.join(', ')}`);
    const ids = saved.ids ?? [];
    const dealers = saved.dealers ?? [];
    if (ids.length === 2 && dealers.slice(0, 2).some((name) => !name)) {
      examples.push(`${view.name}: a saved card has no shop name`);
    }
    const expected = saved.expected ?? [];
    if (ids.length !== 2 || expected.length !== 2) {
      examples.push(`${view.name}: wishlist has ${ids.length} cards, expected 2`);
    } else if (ids[0] !== expected[0] || ids[1] !== expected[1]) {
      examples.push(`${view.name}: wishlist order ${ids.join(', ')}, newest saved first is ${expected.join(', ')}`);
    }
  }
  return { n: 8, name: 'wishlist', status: examples.length ? 'FAIL' : 'PASS', examples: examples.slice(0, 12) };
}

async function loadCatalogue(deps, status) {
  const db = new Map();
  for (let offset = 0; offset < 20_000; offset += 1000) {
    const result = await deps.api(
      status.url,
      `/rest/v1/listings?select=id,dealer_id,brand,model,reference,year,price_cents,price_usd_cents,currency,source_url,created_at,sold_at&order=id.asc&limit=1000&offset=${offset}`,
      { key: status.serviceKey },
    );
    if (!result.ok || !Array.isArray(result.body)) {
      deps.fail('Could not read the catalogue.', 'The checks compare each card to the listing row.', {
        status: result.status,
        body: result.body,
      });
    }
    for (const row of result.body) db.set(row.id, row);
    if (result.body.length < 1000) break;
  }
  const dealers = await deps.api(status.url, '/rest/v1/dealers?select=id,name&limit=1000', { key: status.serviceKey });
  if (!dealers.ok || !Array.isArray(dealers.body)) {
    deps.fail('Could not read shops.', 'Shop order is by dealer_id. Names are only for the report.', {
      status: dealers.status,
      body: dealers.body,
    });
  }
  return { db, names: new Map(dealers.body.map((shop) => [shop.id, shop.name])) };
}

function safeLabel(label) {
  const clean = String(label || 'before').toLowerCase().replace(/[^a-z0-9-]/g, '');
  return clean || 'before';
}

function listenerCommand(port) {
  const listed = spawnSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], { encoding: 'utf8' });
  const pid = Number(String(listed.stdout ?? '').trim().split('\n').find(Boolean));
  if (!Number.isInteger(pid) || pid <= 0) return '';
  const listedCommand = spawnSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8' });
  return listedCommand.stdout ?? '';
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

function exportLooksBuilt(webDir) {
  const indexHtml = path.join(webDir, 'index.html');
  if (!existsSync(indexHtml)) return false;
  const html = readFileSync(indexHtml, 'utf8');
  return html.includes('<script') && !html.includes('%WEB_TITLE%');
}

function exportWeb(deps) {
  const webDir = path.join(deps.skillDir, '.run', 'web');
  const indexHtml = path.join(webDir, 'index.html');
  const stale =
    !exportLooksBuilt(webDir) || statSync(indexHtml).mtimeMs < newestMtime(path.join(deps.root, 'src'));
  if (!stale) return webDir;
  deps.note('Exporting the Expo web build. The first export compiles the app.');
  mkdirSync(webDir, { recursive: true });
  const env = { ...process.env, EXPO_NO_TELEMETRY: '1' };
  delete env.CI;
  const exported = spawnSync(
    'npx',
    ['expo', 'export', '--platform', 'web', '--output-dir', webDir, '--clear'],
    {
      cwd: deps.root,
      encoding: 'utf8',
      timeout: 15 * 60 * 1000,
      env,
    },
  );
  if (exported.status !== 0 || !existsSync(indexHtml)) {
    deps.fail('The Expo web export failed.', 'The app must point at the local stack. The tail of the export is in detail.', {
      detail: `${exported.stdout ?? ''}\n${exported.stderr ?? ''}`.slice(-4000),
    });
  }
  return webDir;
}

function listenerPid(port) {
  const listed = spawnSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], { encoding: 'utf8' });
  const pid = Number(String(listed.stdout ?? '').trim().split('\n').find(Boolean));
  return Number.isInteger(pid) && pid > 0 ? pid : null;
}

async function waitForOwnServer(port, pid) {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    if (listenerPid(port) === pid) {
      try {
        const response = await fetch(`http://127.0.0.1:${port}/`);
        if (response.ok) return true;
      } catch {
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return false;
}

async function serveExport(deps, webDir, port) {
  if (listenerCommand(port)) deps.fail(`Port ${port} is in use.`, 'Pick a free GRAHAM_WEB_PORT.');
  const child = spawn(process.execPath, [path.join(deps.skillDir, 'web-server.mjs'), webDir, String(port)], {
    cwd: deps.root,
    detached: true,
    stdio: 'ignore',
  });
  child.unref();
  const ready = await waitForOwnServer(port, child.pid);
  if (!ready) {
    try {
      process.kill(child.pid, 'SIGTERM');
    } catch {
    }
    deps.fail(`This worktree export did not answer on ${port}.`, 'Another process has the port, so verify-feed serves its own export beside it.');
  }
  return { origin: `http://127.0.0.1:${port}`, pid: child.pid };
}

async function openThisWeb(deps) {
  const preferred = Number(process.env.GRAHAM_WEB_PORT);
  if (Number.isInteger(preferred) && preferred > 0) {
    return serveExport(deps, exportWeb(deps), preferred);
  }
  const holding = listenerCommand(8091);
  if (!holding) {
    const webError = await deps.ensureWeb();
    if (webError) deps.fail(webError, 'verify-feed uses the web command. It does not start a second server.');
    return { origin: WEB_ORIGIN, pid: null };
  }
  if (holding.includes(`${deps.root}${path.sep}`) && holding.includes('web-server.mjs')) {
    return { origin: WEB_ORIGIN, pid: null };
  }
  const webDir = exportWeb(deps);
  let port = 8093;
  while (port < 8120 && listenerCommand(port)) port += 1;
  if (port >= 8120) deps.fail('No free port for this worktree web export.', '8091 is another worktree. Free a port from 8093 to 8119.');
  return serveExport(deps, webDir, port);
}

export async function commandVerifyFeed(deps) {
  const label = safeLabel(deps.label);
  if (deps.dryRun) {
    deps.ok({
      command: 'verify-feed',
      dryRun: true,
      label,
      viewports: VIEWPORTS.map((viewport) => viewport.name),
      checks: [
        'first-paint-grid',
        'card-fields',
        'photo-uncropped',
        'photo-request-params',
        'opens-dealer-page',
        'one-list',
        'shop-order',
        'wishlist',
        'filter',
      ],
      contract: CONTRACT,
    });
    return;
  }
  const status = deps.requireStack();
  const summary = await seedFeed(deps);
  pointLocalApp(deps);
  deps.note('Exporting or reusing the local web build.');
  const web = await openThisWeb(deps);
  const catalogue = await loadCatalogue(deps, status);
  const db = catalogue.db;
  const feed = buildFeed();
  const dir = path.join(deps.evidenceDir(), 'feed', label);
  mkdirSync(dir, { recursive: true });
  const chromium = await deps.loadChromium();
  const browser = await chromium.launch({ headless: true });
  const views = [];
  try {
    for (const viewport of VIEWPORTS) {
      deps.note(`Opening ${viewport.name} signed out.`);
      views.push(await driveViewport(browser, viewport, path.join(dir, `${viewport.name}.png`), web.origin));
    }
  } finally {
    await browser.close();
    if (web.pid) {
      try {
        process.kill(web.pid, 'SIGTERM');
      } catch {
      }
    }
  }
  const checks = [
    checkGrid(views),
    checkFields(views, db, feed.hidden),
    checkPhotos(views),
    checkPhotoUrls(views),
    checkOpen(views),
    checkOneList(views, db),
    checkShopOrder(views, db, catalogue.names),
    checkWishlist(views),
    checkFilter(views, catalogue.names),
  ];
  const summarize = (check) => ({ n: check.n, name: check.name, status: check.status, examples: check.examples });
  const viewportChecks = views.map((view) => ({
    viewport: view.name,
    checks: [
      checkGrid([view]),
      checkFields([view], db, feed.hidden),
      checkPhotos([view]),
      checkPhotoUrls([view]),
      checkOpen([view]),
      checkOneList([view], db),
      checkShopOrder([view], db, catalogue.names),
      checkWishlist([view]),
      checkFilter([view], catalogue.names),
    ].map(summarize),
  }));
  const verdict = {
    command: 'verify-feed',
    label,
    url: `${web.origin}/`,
    contract: CONTRACT,
    seed: summary,
    checks,
    viewports: Object.fromEntries(
      views.map((view) => [
        view.name,
        {
          screenshot: view.screenshot,
          columns: view.columns,
          firstRow: firstRow(view.grid).count,
          heading: view.grid.heading?.text ?? null,
          covering: blocker(view.grid),
          cardCount: view.cards.length,
          error: view.error,
          imageRequests: [...new Set(view.imageRequests)],
          rpcRequests: [...new Set(view.rpcRequests)],
          click: view.click,
          wishlist: view.wishlist,
          headings: view.headings,
          cards: view.cards,
        },
      ]),
    ),
  };
  const verdictFile = path.join(dir, 'verdict.json');
  writeFileSync(verdictFile, `${JSON.stringify(verdict, null, 2)}\n`);
  const failed = checks.filter((check) => check.status === 'FAIL').map((check) => check.name);
  const body = {
    ok: failed.length === 0,
    command: 'verify-feed',
    label,
    verdictFile,
    screenshots: views.map((view) => view.screenshot),
    checks: checks.map(summarize),
    viewportChecks,
  };
  process.stdout.write(`${JSON.stringify(body, null, 2)}\n`);
  if (failed.length) process.exit(1);
}
