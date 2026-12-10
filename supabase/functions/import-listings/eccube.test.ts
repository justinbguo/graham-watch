import { assertEquals } from 'jsr:@std/assert@1';

import { adapterItems } from './catalog.ts';
import {
  eccubePhotoUrl,
  fetchEccubeItems,
  parseEccubeItem,
  parseEccubeListing,
} from './eccube.ts';
import detailHtml from './fixtures/eccube/detail.html' with { type: 'text' };
import listHtml from './fixtures/eccube/list.html' with { type: 'text' };
import pocketHtml from './fixtures/eccube/pocket.html' with { type: 'text' };
import robotsTxt from './fixtures/eccube/robots.txt' with { type: 'text' };
import { classifyCatalogueItem } from './nonwatch.ts';
import type { TextResponse } from './source.ts';
import { quartzHold } from './undated.ts';

const ORIGIN = 'https://firekids.jp';
const LIVE = `${ORIGIN}/products/detail/18891`;
const POCKET = `${ORIGIN}/products/detail/15890`;

function pause(): Promise<void> {
  return Promise.resolve();
}

function respond(body: string, status = 200): TextResponse {
  return { status, body };
}

Deno.test('a doubled JSON-LD image host is the cdn url', () => {
  assertEquals(
    eccubePhotoUrl('https://firekids.jphttps://cdn.firekids.jp/products/18891/18891_1_569495.jpg'),
    'https://cdn.firekids.jp/products/18891/18891_1_569495.jpg',
  );
});

Deno.test('the saved list keeps in-stock cards and a reserved card', () => {
  const parsed = parseEccubeListing(listHtml);
  assertEquals(parsed.done, true);
  assertEquals(
    parsed.cards.map((card) => [card.productId, card.reserved, card.rolex, card.strap, card.pocket, card.priceYen]),
    [
      ['18891', false, false, false, false, 248_000],
      ['19766', false, true, false, false, 980_000],
      ['19774', true, false, false, false, null],
      ['23', false, false, true, false, 34_100],
      ['15890', false, false, false, true, 108_000],
    ],
  );
});

Deno.test('a detail keeps the yen, the 横 width, the year, and cdn photos', () => {
  const product = parseEccubeItem(detailHtml, LIVE);
  assertEquals(product?.forSale, true);
  assertEquals(product?.year, 1970);
  assertEquals(product?.decade, false);
  assertEquals(product?.caseSizeMm, 20);
  assertEquals(product?.priceCents, 24_800_000);
  assertEquals(product?.currency, 'JPY');
  assertEquals(product?.text.includes('Year: 1970'), true);
  assertEquals(product?.text.includes('Case size: 20mm'), true);
  assertEquals(product?.photoUrls[0], 'https://cdn.firekids.jp/products/18891/18891_1_569495.jpg');
  assertEquals(product?.photoUrls.some((url) => url.includes('firekids.jphttps')), false);
  assertEquals(quartzHold({ title: product?.title ?? '', text: product?.text, year: product?.year }), false);
  const headed = parseEccubeItem(
    `<h1 class="ec-headingTitle">セイコー 1965年製 クラウン Ref.6306</h1><script>"name":"選択してください"</script>${detailHtml}`,
    LIVE,
  );
  assertEquals(headed?.title, 'セイコー 1965年製 クラウン Ref.6306');
  assertEquals(headed?.year, 1970);
  const undatedSpec = detailHtml.replace(/製造年[\s\S]*?<\/td>/, '製造年</th><td></td>');
  const fromTitle = parseEccubeItem(
    `<h1 class="ec-headingTitle">セイコー Ref.6306 1965年製 クラウン</h1>${undatedSpec}`,
    LIVE,
  );
  assertEquals(fromTitle?.year, 1965);
  assertEquals(fromTitle?.decade, false);
});

Deno.test('a pocket detail is a pocket watch, and Japanese quartz follows the existing year rule', () => {
  const product = parseEccubeItem(pocketHtml, POCKET);
  assertEquals(product?.forSale, true);
  assertEquals(product?.caseSizeMm, 50);
  assertEquals(product?.title.includes('懐中時計'), true);
  assertEquals(
    classifyCatalogueItem({
      title: product?.title ?? '',
      text: product?.text ?? '',
      productType: null,
      tags: [],
      vendor: null,
      sourceUrl: POCKET,
    }).decision,
    'hold',
  );
  assertEquals(quartzHold({ title: 'セイコー クォーツ', text: 'Movement: クォーツ', year: 1982 }), true);
  assertEquals(
    quartzHold({
      title: 'LONGINES Automatic',
      text: 'Movement: 機械式(自動巻き）\n電池式時計(クオーツ)が台頭し',
      year: 1980,
    }),
    false,
  );
  assertEquals(quartzHold({ title: 'セイコー クオーツ', text: 'Year: 1974' }), false);
  assertEquals(quartzHold({ title: 'セイコー クォーツ', text: '' }), true);
  const quartzText = detailHtml.replace('>手巻き<', '>クォーツ<');
  const quartz = parseEccubeItem(quartzText, LIVE);
  assertEquals(quartz?.text.includes('quartz'), true);
  assertEquals(quartzHold({ title: quartz?.title ?? '', text: quartz?.text, year: quartz?.year }), false);
});

Deno.test('the walker reads in-stock watches and does not fetch Rolex, reserved, straps, or pockets', async () => {
  const seen: string[] = [];
  const read = await fetchEccubeItems(ORIGIN, 20, 1, {
    pause,
    fetchText: (url) => {
      seen.push(url.pathname);
      assertEquals(url.pathname.endsWith('.csv'), false);
      if (url.pathname === '/robots.txt') return Promise.resolve(respond(robotsTxt));
      if (url.pathname === '/products/list') {
        assertEquals(url.searchParams.getAll('status[]'), ['1']);
        return Promise.resolve(respond(listHtml));
      }
      if (url.toString() === LIVE) return Promise.resolve(respond(detailHtml));
      return Promise.resolve(respond('missing', 404));
    },
  });
  assertEquals(seen.includes('/products/detail/19766'), false);
  assertEquals(seen.includes('/products/detail/19774'), false);
  assertEquals(seen.includes('/products/detail/23'), false);
  assertEquals(seen.includes('/products/detail/15890'), false);
  assertEquals(read?.complete, true);
  assertEquals(
    read?.items.map((item) => [item.externalId, item.holdReason, item.priceCents]),
    [
      ['eccube:23', 'strap', 3_410_000],
      ['eccube:15890', 'not_a_watch', 10_800_000],
      ['eccube:18891', undefined, 24_800_000],
    ],
  );
  assertEquals(read?.skipped.map((row) => row.reason), ['rolex', 'reserved']);
});

Deno.test('EC-CUBE claims firekids.jp before Shopify', async () => {
  const calls: string[] = [];
  const read = await adapterItems(`${ORIGIN}/`, 5, 1, {
    pause,
    fetchText: (url) => {
      calls.push(url.pathname);
      if (url.pathname === '/robots.txt') return Promise.resolve(respond(robotsTxt));
      if (url.pathname === '/products/list') return Promise.resolve(respond(listHtml));
      if (url.toString() === LIVE) return Promise.resolve(respond(detailHtml));
      return Promise.resolve(respond('', 404));
    },
  });
  assertEquals(read?.provider, 'eccube');
  assertEquals(calls.includes('/products.json'), false);
  let called = 0;
  const other = await fetchEccubeItems('https://example.com', 5, 1, {
    pause,
    fetchText: () => {
      called += 1;
      return Promise.resolve(respond(''));
    },
  });
  assertEquals(other, null);
  assertEquals(called, 0);
});

Deno.test('EC-CUBE skips detail fetches for already-known live watches', async () => {
  const seen: string[] = [];
  const read = await fetchEccubeItems(`${ORIGIN}/`, 10, 1, {
    pause,
    known: {
      liveExternalIds: new Set(['eccube:18891']),
      liveUrlKeys: new Set(),
      heldExternalIds: new Set(['eccube:23', 'eccube:15890']),
      heldUrlKeys: new Set(),
      soldExternalIds: new Set(),
      soldUrlKeys: new Set(),
    },
    fetchText: (url) => {
      seen.push(url.pathname);
      if (url.pathname === '/robots.txt') return Promise.resolve(respond(robotsTxt));
      if (url.pathname === '/products/list') return Promise.resolve(respond(listHtml));
      return Promise.resolve(respond('unexpected detail fetch', 500));
    },
  });
  assertEquals(read?.complete, true);
  assertEquals(read?.items, []);
  assertEquals(read?.unchangedExternalIds, ['eccube:23', 'eccube:15890', 'eccube:18891']);
  assertEquals(seen.includes('/products/detail/18891'), false);
});
