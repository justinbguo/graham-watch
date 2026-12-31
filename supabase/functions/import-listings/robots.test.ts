import { assertEquals, assertThrows } from 'jsr:@std/assert@1';

import {
  CatalogueRefused,
  ROBOTS_BACKOFF_MS,
  assertCrawlDelay,
  createPacer,
  createSharedGate,
  fetchRobots,
  parseRobots,
  policyFromRobotsResponse,
  robotsBodyIsHtml,
} from './robots.ts';
import { USER_AGENT, parseRetryAfterMs, shouldRetryViaProxy, type TextResponse } from './source.ts';

Deno.test('fetchRobots backs off through a 429 window and returns the first answer', async () => {
  const answers: Array<TextResponse | null> = [
    { status: 429, body: '' },
    { status: 429, body: '' },
    { status: 200, body: 'User-agent: *\n' },
  ];
  const pauses: number[] = [];
  const asked: string[] = [];
  const response = await fetchRobots(
    new URL('https://shop.example/robots.txt'),
    async (url) => {
      asked.push(url.pathname);
      return answers.shift() ?? null;
    },
    async (ms) => {
      pauses.push(ms);
    },
  );
  assertEquals(response?.status, 200);
  assertEquals(asked.length, 3);
  assertEquals(pauses, ROBOTS_BACKOFF_MS.slice(0, 2));
});

Deno.test('fetchRobots gives up after the last backoff and returns the throttle', async () => {
  const pauses: number[] = [];
  const response = await fetchRobots(
    new URL('https://shop.example/robots.txt'),
    async () => ({ status: 429, body: '' }),
    async (ms) => {
      pauses.push(ms);
    },
  );
  assertEquals(response?.status, 429);
  assertEquals(pauses, ROBOTS_BACKOFF_MS);
});

Deno.test('fetchRobots retries an HTML challenge served as robots.txt', async () => {
  const answers: Array<TextResponse | null> = [
    { status: 200, body: '<!DOCTYPE html><html><head></head></html>' },
    { status: 200, body: 'User-agent: *\nAllow: /\n' },
  ];
  const pauses: number[] = [];
  const response = await fetchRobots(
    new URL('https://shop.example/robots.txt'),
    async () => answers.shift() ?? null,
    async (ms) => {
      pauses.push(ms);
    },
    () => false,
  );
  assertEquals(response?.body, 'User-agent: *\nAllow: /\n');
  assertEquals(pauses, [ROBOTS_BACKOFF_MS[0]]);
});

Deno.test('fetchRobots does not retry a 404 or a 200', async () => {
  let calls = 0;
  const response = await fetchRobots(
    new URL('https://shop.example/robots.txt'),
    async () => {
      calls += 1;
      return { status: 404, body: '' };
    },
    async () => {
      throw new Error('should not pause');
    },
  );
  assertEquals(response?.status, 404);
  assertEquals(calls, 1);
});

Deno.test('fetchRobots honors retryAfterMs and notifies onThrottle on 429', async () => {
  const answers: Array<TextResponse | null> = [
    { status: 429, body: '', retryAfterMs: 12_000 },
    { status: 200, body: 'User-agent: *\n' },
  ];
  const pauses: number[] = [];
  const throttles: number[] = [];
  const response = await fetchRobots(
    new URL('https://shop.example/robots.txt'),
    async () => answers.shift() ?? null,
    async (ms) => {
      pauses.push(ms);
    },
    undefined,
    (ms) => throttles.push(ms),
  );
  assertEquals(response?.status, 200);
  assertEquals(pauses, [12_000]);
  assertEquals(throttles, [12_000]);
});

Deno.test('parseRetryAfterMs handles seconds, HTTP dates, caps, and invalid headers', () => {
  const now = Date.parse('2026-12-11T18:00:00Z');
  assertEquals(parseRetryAfterMs('30', now), 30_000);
  assertEquals(parseRetryAfterMs('999', now), 120_000);
  assertEquals(parseRetryAfterMs('Fri, 11 Dec 2026 18:00:45 GMT', now), 45_000);
  assertEquals(parseRetryAfterMs('0', now), null);
  assertEquals(parseRetryAfterMs('bogus', now), null);
  assertEquals(parseRetryAfterMs(null, now), null);
});

Deno.test('createSharedGate serializes concurrent callers and applies shared cooldowns', async () => {
  let clock = 1_000;
  const pauses: number[] = [];
  const order: string[] = [];
  const gate = createSharedGate({
    floorMs: 1_500,
    now: () => clock,
    pause: async (ms) => {
      pauses.push(ms);
      clock += ms;
    },
  });

  const first = gate.run(async () => {
    order.push(`a@${clock}`);
    gate.cooldown(10_000);
    return 'a';
  });
  const second = gate.run(async () => {
    order.push(`b@${clock}`);
    return 'b';
  });

  assertEquals(await Promise.all([first, second]), ['a', 'b']);
  assertEquals(order, ['a@1000', 'b@11000']);
  assertEquals(pauses, [10_000]);
});

/**
 * The rules that matter from a current Shopify storefront robots.txt.
 * `*` allows the catalogue. Stacked collection filters and the cart are not
 * for us. The adsbot group is a different crawler.
 */
const SHOPIFY = `
User-agent: *
Allow: /
Disallow: /admin
Disallow: /cart/
Disallow: /recommendations/products
Disallow: /collections/*sort_by*
Disallow: /collections/*filter*&*filter*
Disallow: /*?*oseid=*

User-agent: adsbot-google
Disallow: /products.json
`;

function allows(path: string, body = SHOPIFY, agent = USER_AGENT): boolean {
  return parseRobots(body, agent).allows(new URL(path, 'https://shop.example'));
}

Deno.test('the Shopify catalogue feed is allowed, and the private paths are not', () => {
  assertEquals(allows('/products.json'), true);
  assertEquals(allows('/products.json?limit=250&page=2'), true);
  assertEquals(allows('/meta.json'), true);
  assertEquals(allows('/collections/inventory/products.json?limit=250'), true);
  assertEquals(allows('/admin'), false);
  assertEquals(allows('/cart/'), false);
  assertEquals(allows('/recommendations/products'), false);
  assertEquals(allows('/collections/watches?sort_by=best-selling'), false);
});

Deno.test('one availability filter is allowed and two stacked filters are not', () => {
  assertEquals(allows('/collections/all?filter.v.availability=1'), true);
  assertEquals(allows('/collections/all?filter.v.availability=1&filter.p.vendor=Rolex'), false);
});

Deno.test('the adsbot group does not apply to GrahamBot', () => {
  assertEquals(allows('/products.json'), true);
});

Deno.test('a group that names GrahamBot beats the star group', () => {
  const body = `
User-agent: *
Allow: /

User-agent: GrahamBot
Disallow: /products.json
`;
  assertEquals(allows('/products.json', body), false);
  assertEquals(allows('/pages/about', body), true);
});

Deno.test('an empty file and a missing rule allow the path', () => {
  assertEquals(allows('/products.json', ''), true);
  assertEquals(allows('/products.json', 'User-agent: *\n'), true);
});

Deno.test('a file with no user-agent line allows the site', () => {
  const body = `
Sitemap: https://shop.example/sitemap.xml
Disallow: /private
`;
  assertEquals(allows('/products.json', body), true);
  assertEquals(parseRobots(body, USER_AGENT).crawlDelayMs, null);
});

Deno.test('an HTML challenge served as robots.txt is refused', () => {
  assertEquals(robotsBodyIsHtml('<!DOCTYPE html><html></html>'), true);
  assertThrows(
    () => policyFromRobotsResponse(200, '<html><body>Checking your browser</body></html>'),
    CatalogueRefused,
  );
  assertThrows(
    () =>
      policyFromRobotsResponse(
        202,
        '<html><head><meta http-equiv="refresh" content="0;/.well-known/sgcaptcha/"></head></html>',
      ),
    CatalogueRefused,
  );
});

Deno.test('a crawl-delay over 10 seconds is a refusal', () => {
  assertThrows(() => assertCrawlDelay(10_001), CatalogueRefused);
  assertCrawlDelay(10_000);
  assertCrawlDelay(5_000);
  assertCrawlDelay(null);
});

Deno.test('a 10s crawl-delay fits a 20s budget and does not fit a 5s budget', async () => {
  const pauses: number[] = [];
  const pause = async (ms: number) => {
    pauses.push(ms);
  };
  const tooSlow = createPacer({
    crawlDelayMs: 10_000,
    floorMs: 1_000,
    budgetMs: 5_000,
    pause,
  });
  assertEquals(await tooSlow(), false);
  const fits = createPacer({
    crawlDelayMs: 10_000,
    floorMs: 1_000,
    budgetMs: 20_000,
    pause,
  });
  assertEquals(await fits(), true);
  assertEquals(pauses, [10_000]);
});

Deno.test('crawl-delay is read in milliseconds from the group that applies', () => {
  const body = `
User-agent: *
Crawl-delay: 2

User-agent: adsbot-google
Crawl-delay: 10
`;
  assertEquals(parseRobots(body, USER_AGENT).crawlDelayMs, 2_000);
});

Deno.test('shouldRetryViaProxy triggers on blocks, failures, and HTML challenges on text/JSON', () => {
  assertEquals(shouldRetryViaProxy(null, 'text/plain'), true);
  assertEquals(shouldRetryViaProxy({ status: 403, body: 'Forbidden' }, 'application/json'), true);
  assertEquals(shouldRetryViaProxy({ status: 429, body: 'Too Many' }, 'application/json'), true);
  assertEquals(shouldRetryViaProxy({ status: 503, body: 'Unavailable' }, 'text/html'), true);
  assertEquals(shouldRetryViaProxy({ status: 200, body: '<!doctype html><html>Challenge</html>' }, 'text/plain'), true);
  assertEquals(shouldRetryViaProxy({ status: 200, body: '<html>Challenge</html>' }, 'application/json'), true);
  assertEquals(shouldRetryViaProxy({ status: 200, body: 'User-agent: *\nAllow: /' }, 'text/plain'), false);
  assertEquals(shouldRetryViaProxy({ status: 200, body: '<!doctype html><html>Shop</html>' }, 'text/html'), false);
  assertEquals(shouldRetryViaProxy({ status: 404, body: 'Not Found' }, 'text/plain'), false);
});
