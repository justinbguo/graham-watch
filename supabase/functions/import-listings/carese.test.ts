import { assertEquals } from 'jsr:@std/assert@1';

import { fetchCareseItems, parseCareseItem, parseCareseListing } from './carese.ts';
import { adapterItems } from './catalog.ts';
import listHtml from './fixtures/carese/list.html' with { type: 'text' };
import liveHtml from './fixtures/carese/live.html' with { type: 'text' };
import pocketHtml from './fixtures/carese/pocket.html' with { type: 'text' };
import robotsTxt from './fixtures/carese/robots.txt' with { type: 'text' };
import soldHtml from './fixtures/carese/sold.html' with { type: 'text' };
import type { TextResponse } from './source.ts';

const ORIGIN = 'https://www.antiquewatch-carese.com';
const LIVE = `${ORIGIN}/mens-watch/other/mo3539-lemania-15tl.html`;
const POCKET = `${ORIGIN}/mens-watch/pocket-watch/mo2977-lemania-chronograph-pocket-watch.html`;

function pause(): Promise<void> {
  return Promise.resolve();
}

function respond(body: string, status = 200): TextResponse {
  return { status, body };
}

Deno.test('the saved list separates a live watch, Rolex, sold, and a pocket watch', () => {
  const cards = parseCareseListing(listHtml);
  assertEquals(
    cards.map((card) => [card.itemNo, card.sold, card.rolex, card.pocket, card.priceYen]),
    [
      ['mo3539', false, false, false, 880_000],
      ['mu2264', false, true, false, 1_078_000],
      ['mu2238', true, false, false, null],
      ['mo2583', true, true, true, null],
    ],
  );
});

Deno.test('a live detail uses the tax-included yen, the decade, and the case width', () => {
  const product = parseCareseItem(liveHtml, LIVE);
  assertEquals(product?.forSale, true);
  assertEquals(product?.itemNo, 'mo3539');
  assertEquals(product?.title, 'LEMANIA CHRONOGRAPH');
  assertEquals(product?.year, 1940);
  assertEquals(product?.decade, true);
  assertEquals(product?.caseSizeMm, 37.5);
  assertEquals(product?.priceCents, 88_000_000);
  assertEquals(product?.currency, 'JPY');
  assertEquals(product?.text.includes('Year: 1940'), true);
  assertEquals(product?.text.includes('1940s'), true);
  assertEquals(product?.text.includes('Case size: 37.5mm'), true);
  assertEquals(product?.photoUrls[0], `${ORIGIN}/system/wp-content/uploads/2026/12/mo3539-1.jpg`);
  assertEquals(new Set(product?.photoUrls).size, product?.photoUrls.length);
});

Deno.test('a sold detail and a pocket-watch detail are not for sale', () => {
  const sold = parseCareseItem(soldHtml, `${ORIGIN}/mens-watch/jaeger-lecoultre/mu2238.html`);
  assertEquals(sold?.forSale, false);
  const pocket = parseCareseItem(pocketHtml, POCKET);
  assertEquals(pocket?.forSale, false);
  assertEquals(pocket?.pocket, true);
  assertEquals(pocket?.year, 1940);
  assertEquals(pocket?.decade, true);
});

Deno.test('the walker fetches the live watch and skips sold and Rolex', async () => {
  const seen: string[] = [];
  const read = await fetchCareseItems(`${ORIGIN}/`, 20, 1, {
    pause,
    fetchText: (url) => {
      seen.push(url.pathname);
      if (url.pathname === '/robots.txt') return Promise.resolve(respond(robotsTxt));
      if (url.pathname === '/mens-watch') return Promise.resolve(respond(listHtml));
      if (url.pathname === '/mens-watch/page/2') return Promise.resolve(respond('<ul class="watch_item_list"></ul>'));
      if (url.toString() === LIVE) return Promise.resolve(respond(liveHtml));
      return Promise.resolve(respond('missing', 404));
    },
  });
  assertEquals(seen.includes('/mens-watch/rolex/mu2264.html'), false);
  assertEquals(seen.some((path) => path.includes('mu2238')), false);
  assertEquals(seen.includes('/mens-watch/pocket-watch/mo2583.html'), false);
  assertEquals(read?.complete, true);
  assertEquals(read?.items.map((item) => [item.externalId, item.priceCents, item.currency]), [
    ['carese:mo3539', 88_000_000, 'JPY'],
  ]);
  assertEquals(read?.skipped.map((row) => row.reason), ['rolex', 'sold', 'sold']);
});

Deno.test('CARESE claims antiquewatch-carese.com before Shopify', async () => {
  const calls: string[] = [];
  const read = await adapterItems(`${ORIGIN}/mens-watch`, 5, 1, {
    pause,
    fetchText: (url) => {
      calls.push(url.pathname);
      if (url.pathname === '/robots.txt') return Promise.resolve(respond(robotsTxt));
      if (url.pathname === '/mens-watch') return Promise.resolve(respond(listHtml));
      if (url.pathname.startsWith('/mens-watch/page/')) return Promise.resolve(respond('<ul></ul>'));
      if (url.toString() === LIVE) return Promise.resolve(respond(liveHtml));
      return Promise.resolve(respond('', 404));
    },
  });
  assertEquals(read?.provider, 'carese');
  assertEquals(read?.items[0]?.externalId, 'carese:mo3539');
  assertEquals(calls.includes('/products.json'), false);
  let called = 0;
  const other = await fetchCareseItems('https://example.com', 5, 1, {
    pause,
    fetchText: () => {
      called += 1;
      return Promise.resolve(respond(''));
    },
  });
  assertEquals(other, null);
  assertEquals(called, 0);
});
