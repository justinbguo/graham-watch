import { assertEquals } from 'jsr:@std/assert@1';

import { fetchBaseItems, parseBaseItem, parseBaseListing } from './base.ts';
import { adapterItems } from './catalog.ts';
import braceletHtml from './fixtures/base/bracelet.html' with { type: 'text' };
import listHtml from './fixtures/base/list.html' with { type: 'text' };
import liveHtml from './fixtures/base/live.html' with { type: 'text' };
import robotsTxt from './fixtures/base/robots.txt' with { type: 'text' };
import soldHtml from './fixtures/base/sold.html' with { type: 'text' };
import { parseRobots } from './robots.ts';
import { USER_AGENT, type TextResponse } from './source.ts';

const ORIGIN = 'https://shop.jwatchman.com';
const LIVE = `${ORIGIN}/items/139813440`;

function pause(): Promise<void> {
  return Promise.resolve();
}

function respond(body: string, status = 200): TextResponse {
  return { status, body };
}

Deno.test('the saved list keeps the live watch and names sold, archive, hold, and a bracelet', () => {
  const cards = parseBaseListing(listHtml);
  assertEquals(
    cards.map((card) => [card.itemId, card.kind, card.sold, card.priceYen]),
    [
      ['164329647', 'watch', true, 828_000],
      ['139813440', 'watch', false, 698_000],
      ['154884259', 'archive', false, null],
      ['141100906', 'hold', true, 148_000],
      ['146676307', 'accessory', true, null],
    ],
  );
});

Deno.test('a live detail keeps the tax-in yen, the 横 width, and the large photos', () => {
  const product = parseBaseItem(liveHtml, LIVE);
  assertEquals(product?.forSale, true);
  assertEquals(product?.year, 1958);
  assertEquals(product?.decade, false);
  assertEquals(product?.caseSizeMm, 35);
  assertEquals(product?.priceCents, 69_800_000);
  assertEquals(product?.currency, 'JPY');
  assertEquals(product?.text.includes('Year: 1958'), true);
  assertEquals(product?.text.startsWith('Case size: 35mm'), true);
  assertEquals(product?.photoUrls[0]?.includes('width=1200'), true);
  assertEquals(new Set(product?.photoUrls).size, product?.photoUrls.length);
});

Deno.test('a sold detail and a bracelet detail are not for sale', () => {
  const sold = parseBaseItem(soldHtml, `${ORIGIN}/items/164329647`);
  assertEquals(sold?.forSale, false);
  assertEquals(sold?.kind, 'watch');
  const bracelet = parseBaseItem(braceletHtml, `${ORIGIN}/items/146676307`);
  assertEquals(bracelet?.kind, 'accessory');
  assertEquals(bracelet?.forSale, false);
  assertEquals(bracelet?.priceCents, null);
});

Deno.test('GrahamBot is not the blocked agent group, so the shop crawl-delay stays unset', () => {
  const policy = parseRobots(robotsTxt, USER_AGENT);
  assertEquals(policy.crawlDelayMs, null);
  assertEquals(policy.allows(new URL('/items/139813440', ORIGIN)), true);
  assertEquals(policy.allows(new URL('/cart/1', ORIGIN)), false);
});

Deno.test('the walker fetches the live watch only and holds the bracelet', async () => {
  const seen: string[] = [];
  const read = await fetchBaseItems(ORIGIN, 20, 1, {
    pause,
    fetchText: (url) => {
      seen.push(`${url.pathname}${url.search}`);
      if (url.pathname === '/robots.txt') return Promise.resolve(respond(robotsTxt));
      if (url.pathname === '/' && url.searchParams.get('page') === '1') return Promise.resolve(respond(listHtml));
      if (url.pathname === '/' ) return Promise.resolve(respond('<div class="itemList"></div>'));
      if (url.toString() === LIVE) return Promise.resolve(respond(liveHtml));
      return Promise.resolve(respond('missing', 404));
    },
  });
  assertEquals(seen.includes('/items/164329647'), false);
  assertEquals(seen.includes('/items/154884259'), false);
  assertEquals(seen.includes('/items/141100906'), false);
  assertEquals(seen.includes('/items/146676307'), false);
  assertEquals(read?.complete, true);
  assertEquals(read?.items.map((item) => [item.externalId, item.holdReason, item.available, item.priceCents]), [
    ['base:139813440', undefined, true, 69_800_000],
    ['base:146676307', 'accessory', false, null],
  ]);
  assertEquals(read?.skipped.map((row) => row.reason), ['sold', 'archive', 'hold']);
});

Deno.test('a repeated listing page is the end of the BASE catalogue', async () => {
  const seen: string[] = [];
  const read = await fetchBaseItems(ORIGIN, 20, 1, {
    pause,
    fetchText: (url) => {
      seen.push(`${url.pathname}${url.search}`);
      if (url.pathname === '/robots.txt') return Promise.resolve(respond(robotsTxt));
      if (url.pathname === '/') return Promise.resolve(respond(listHtml));
      if (url.toString() === LIVE) return Promise.resolve(respond(liveHtml));
      return Promise.resolve(respond('missing', 404));
    },
  });
  assertEquals(
    seen.filter((path) => path.startsWith('/?page=')),
    ['/?page=1', '/?page=2'],
  );
  assertEquals(read?.complete, true);
  assertEquals(read?.items.filter((item) => item.externalId === 'base:139813440').length, 1);
});

Deno.test('BASE claims shop.jwatchman.com before Shopify', async () => {
  const calls: string[] = [];
  const read = await adapterItems(ORIGIN, 5, 1, {
    pause,
    fetchText: (url) => {
      calls.push(url.pathname);
      if (url.pathname === '/robots.txt') return Promise.resolve(respond(robotsTxt));
      if (url.pathname === '/') return Promise.resolve(respond(listHtml));
      if (url.toString() === LIVE) return Promise.resolve(respond(liveHtml));
      return Promise.resolve(respond('', 404));
    },
  });
  assertEquals(read?.provider, 'base');
  assertEquals(read?.items[0]?.externalId, 'base:139813440');
  assertEquals(calls.includes('/products.json'), false);

  let called = 0;
  const other = await fetchBaseItems('https://example.com', 5, 1, {
    pause,
    fetchText: () => {
      called += 1;
      return Promise.resolve(respond(''));
    },
  });
  assertEquals(other, null);
  assertEquals(called, 0);
});
