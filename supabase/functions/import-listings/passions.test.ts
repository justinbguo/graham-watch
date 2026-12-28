import { assertEquals } from 'jsr:@std/assert@1';

import { adapterItems } from './catalog.ts';
import lastHtml from './fixtures/passions/last.html' with { type: 'text' };
import listHtml from './fixtures/passions/list.html' with { type: 'text' };
import patekHtml from './fixtures/passions/patek.html' with { type: 'text' };
import robotsTxt from './fixtures/passions/robots.txt' with { type: 'text' };
import soldListHtml from './fixtures/passions/sold-list.html' with { type: 'text' };
import unHtml from './fixtures/passions/un.html' with { type: 'text' };
import {
  fetchPassionsItems,
  parsePassionsItem,
  parsePassionsListing,
  passionsPriceCents,
  passionsYear,
} from './passions.ts';
import type { TextResponse } from './source.ts';

const ORIGIN = 'https://www.passions.com.sg';
const LIST = `${ORIGIN}/v2/catalogue/vintage-watches`;
const UN = `${ORIGIN}/v2/watch/c1936-ulysse-nardin-scientific-dial-rectangular-chromed-brass-with-box-and-paper`;
const PATEK = `${ORIGIN}/v2/watch/c1955-patek-philippe-co-gen%C3%A8ve-rare-35mm-waterproof-calatrava-ref2526-enamel-dial-automatic-18`;

function pause(): Promise<void> {
  return Promise.resolve();
}

function respond(body: string, status = 200): TextResponse {
  return { status, body };
}

function io(pages: Record<string, string>, extra: Record<string, unknown> = {}) {
  const seen: string[] = [];
  const pauses: number[] = [];
  return {
    seen,
    pauses,
    options: {
      pause: async (ms: number) => {
        pauses.push(ms);
      },
      budgetMs: 120_000,
      fetchText: (url: URL) => {
        seen.push(`${url.pathname}${url.search}`);
        if (url.pathname === '/robots.txt' || url.pathname === '/v2/robots.txt') {
          return Promise.resolve(respond(robotsTxt));
        }
        const key = `${url.pathname}${url.search}`;
        if (pages[key]) return Promise.resolve(respond(pages[key]));
        if (pages[url.pathname]) return Promise.resolve(respond(pages[url.pathname]));
        return Promise.resolve(respond('', 404));
      },
      ...extra,
    },
  };
}

Deno.test('S$ amounts become SGD cents', () => {
  assertEquals(passionsPriceCents('S$3,990.00'), 399_000);
  assertEquals(passionsPriceCents('S$103,000.00'), 10_300_000);
  assertEquals(passionsPriceCents('Price on request'), null);
});

Deno.test('the listing page keeps stock, SGD price, and availability', () => {
  const cards = parsePassionsListing(listHtml, LIST) ?? [];
  assertEquals(cards.length, 12);
  assertEquals(cards[0]?.stockNo, 'B088B-Patek');
  assertEquals(cards[0]?.priceCents, 10_300_000);
  assertEquals(cards[0]?.available, true);
  assertEquals(cards[0]?.rolex, false);
  assertEquals(cards[1]?.rolex, true);
  assertEquals(cards[5]?.stockNo, 'B166-UN');
  assertEquals(cards[5]?.priceCents, 399_000);
});

Deno.test('a sold card is not available', () => {
  const cards = parsePassionsListing(soldListHtml, LIST) ?? [];
  assertEquals(cards[0]?.available, false);
  assertEquals(cards[0]?.status, 'Sold!');
});

Deno.test('a live detail keeps SGD, year, reference, case size, gender, and gallery', () => {
  const patek = parsePassionsItem(patekHtml, PATEK);
  assertEquals(patek?.stockNo, 'B088B-Patek');
  assertEquals(patek?.priceCents, 10_300_000);
  assertEquals(patek?.currency, 'SGD');
  assertEquals(patek?.year, 1955);
  assertEquals(patek?.reference, '2526');
  assertEquals(patek?.caseSizeMm, 35.5);
  assertEquals(patek?.gender, 'Gents');
  assertEquals(patek?.forSale, true);
  assertEquals((patek?.photoUrls.length ?? 0) >= 8, true);
  assertEquals(patek?.photoUrls[0]?.includes('/imagecache/watermark/'), true);
  assertEquals(patek?.text.includes('Cal.12-600AT'), true);

  const un = parsePassionsItem(unHtml, UN);
  assertEquals(un?.stockNo, 'B166-UN');
  assertEquals(un?.priceCents, 399_000);
  assertEquals(un?.currency, 'SGD');
  assertEquals(un?.year, 1936);
  assertEquals(un?.caseSizeMm, 22);
  assertEquals(un?.gender, 'Gents');
  assertEquals((un?.photoUrls.length ?? 0) >= 8, true);
});

Deno.test('C.1955 and a dated year field both yield a year', () => {
  assertEquals(passionsYear('C.1955 Patek Philippe', null), 1955);
  assertEquals(passionsYear('Ulysse Nardin', 'Comes with dated 10 Oct 1936 paper'), 1936);
});

Deno.test('the walker skips Rolex and sold cards, stores SGD, and checkpoints a short budget', async () => {
  const pages = {
    '/v2/catalogue/vintage-watches': listHtml,
    '/v2/watch/c1955-patek-philippe-co-gen%C3%A8ve-rare-35mm-waterproof-calatrava-ref2526-enamel-dial-automatic-18': patekHtml,
    '/v2/watch/c1936-ulysse-nardin-scientific-dial-rectangular-chromed-brass-with-box-and-paper': unHtml,
    '/v2/watch/c1945-patek-philippe-geneve-top-hat-ref1450-rectangular-manual-winding-watch-18kyg-with-archiv': patekHtml,
    '/v2/watch/c1953-patek-philippe-31mm-calatrava-ref25061-cal10-200-with-roman-dial-and-small-seconds-18kyg': patekHtml,
    '/v2/watch/c1940s-eterna-38mm-chronograph-with-3-registers-black-gilt-dial-manual-winding-waterproof-stee': unHtml,
    '/v2/watch/c1960s-zenith-345mm-manual-winding-two-counters-chronograph-with-146d-column-wheel-movement-18': unHtml,
  };
  const run = io(pages);
  const read = await fetchPassionsItems(`${ORIGIN}/v2/catalogue/vintage-watches`, 20, 1, run.options);
  assertEquals(read?.recognized, true);
  assertEquals(read?.items.every((item) => item.currency === 'SGD'), true);
  assertEquals(read?.items.some((item) => item.externalId === 'passions:B088B-Patek'), true);
  assertEquals(read?.items.find((item) => item.externalId === 'passions:B088B-Patek')?.priceCents, 10_300_000);
  assertEquals(read?.skipped.some((row) => row.reason === 'rolex'), true);
  assertEquals(run.seen.some((path) => path.includes('rolex')), false);
  assertEquals(run.pauses.every((ms) => ms === 10_000), true);

  const sold = io({
    '/v2/catalogue/vintage-watches': soldListHtml,
    '/v2/watch/c1936-ulysse-nardin-scientific-dial-rectangular-chromed-brass-with-box-and-paper': unHtml,
    '/v2/watch/c1945-patek-philippe-geneve-top-hat-ref1450-rectangular-manual-winding-watch-18kyg-with-archiv': patekHtml,
    '/v2/watch/c1953-patek-philippe-31mm-calatrava-ref25061-cal10-200-with-roman-dial-and-small-seconds-18kyg': patekHtml,
    '/v2/watch/c1940s-eterna-38mm-chronograph-with-3-registers-black-gilt-dial-manual-winding-waterproof-stee': unHtml,
    '/v2/watch/c1960s-zenith-345mm-manual-winding-two-counters-chronograph-with-146d-column-wheel-movement-18': unHtml,
  });
  const soldRead = await fetchPassionsItems(ORIGIN, 20, 1, sold.options);
  assertEquals(sold.seen.includes('/v2/watch/c1955-patek-philippe-co-gen%C3%A8ve-rare-35mm-waterproof-calatrava-ref2526-enamel-dial-automatic-18'), false);
  assertEquals(soldRead?.skipped.some((row) => row.reason === 'sold'), true);

  const tight = io(pages, { budgetMs: 5_000 });
  const stopped = await fetchPassionsItems(ORIGIN, 20, 1, tight.options);
  assertEquals(stopped?.complete, false);
  assertEquals(stopped?.nextPage, 1);
  assertEquals(stopped?.items, []);
});

Deno.test('Drupal page=1 is listing page 2, and a last page ends the read', async () => {
  const run = io({
    '/v2/catalogue/vintage-watches?page=1': lastHtml,
    '/v2/watch/c1936-ulysse-nardin-scientific-dial-rectangular-chromed-brass-with-box-and-paper': unHtml,
  });
  const read = await fetchPassionsItems(ORIGIN, 20, 1, { ...run.options, startPage: 2, maxPages: 1 });
  assertEquals(run.seen.includes('/v2/catalogue/vintage-watches?page=1'), true);
  assertEquals(read?.complete, true);
  assertEquals(read?.items[0]?.externalId, 'passions:B166-UN');
});

Deno.test('Passions claims passions.com.sg before Shopify', async () => {
  const run = io({
    '/v2/catalogue/vintage-watches': listHtml,
    '/v2/watch/c1955-patek-philippe-co-gen%C3%A8ve-rare-35mm-waterproof-calatrava-ref2526-enamel-dial-automatic-18': patekHtml,
    '/v2/watch/c1936-ulysse-nardin-scientific-dial-rectangular-chromed-brass-with-box-and-paper': unHtml,
    '/v2/watch/c1945-patek-philippe-geneve-top-hat-ref1450-rectangular-manual-winding-watch-18kyg-with-archiv': patekHtml,
    '/v2/watch/c1953-patek-philippe-31mm-calatrava-ref25061-cal10-200-with-roman-dial-and-small-seconds-18kyg': patekHtml,
    '/v2/watch/c1940s-eterna-38mm-chronograph-with-3-registers-black-gilt-dial-manual-winding-waterproof-stee': unHtml,
    '/v2/watch/c1960s-zenith-345mm-manual-winding-two-counters-chronograph-with-146d-column-wheel-movement-18': unHtml,
  });
  const read = await adapterItems(`${ORIGIN}/v2/catalogue/vintage-watches`, 5, 1, {
    pause,
    budgetMs: 120_000,
    maxPages: 1,
    fetchText: run.options.fetchText,
  });
  assertEquals(read?.provider, 'passions');
  assertEquals(run.seen.includes('/products.json'), false);
  const other = await fetchPassionsItems('https://example.com', 5, 1, { pause, fetchText: () => Promise.resolve(respond('')) });
  assertEquals(other, null);
});
