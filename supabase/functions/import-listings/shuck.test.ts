import { assertEquals, assertRejects } from 'jsr:@std/assert@1';

import { adapterItems } from './catalog.ts';
import { caseWidthMm } from './caseWidth.ts';
import listHtml from './fixtures/shuck/list.html' with { type: 'text' };
import page4Html from './fixtures/shuck/list-page4.html' with { type: 'text' };
import robotsTxt from './fixtures/shuck/robots.txt' with { type: 'text' };
import royalHtml from './fixtures/shuck/royal.html' with { type: 'text' };
import soldHtml from './fixtures/shuck/sold.html' with { type: 'text' };
import { CatalogueRefused } from './robots.ts';
import { fetchShuckItems, parseShuckItem, parseShuckListing } from './shuck.ts';
import type { TextResponse } from './source.ts';

const ORIGIN = 'https://www.shucktheoyster.com';
const LIST = `${ORIGIN}/portfolio-category/vintage-watches/`;
const ROYAL = `${ORIGIN}/portfolio/audemars-royal-oak-15300st-full-set-wow/`;
const SOLD = `${ORIGIN}/portfolio/audemars-vintage-dress-watch-wow-2/`;
const DIAL = `${ORIGIN}/portfolio/patek-philippe-aquanaut-5065-dial/`;

function pause(): Promise<void> {
  return Promise.resolve();
}

function respond(body: string, status = 200): TextResponse {
  return { status, body };
}

Deno.test('the saved vintage-watches page marks SOLD cards and page 4 marks parts', () => {
  const cards = parseShuckListing(listHtml);
  assertEquals(cards?.some((card) => card.url === ROYAL && !card.sold && !card.parts), true);
  assertEquals(cards?.some((card) => card.url === SOLD && card.sold), true);
  assertEquals((cards?.filter((card) => card.sold).length ?? 0) >= 1, true);
  const page4 = parseShuckListing(page4Html);
  assertEquals(page4?.some((card) => card.url === DIAL && card.parts), true);
  assertEquals(parseShuckListing('<html></html>'), null);
});

Deno.test('a live portfolio page yields labelled specs, EUR price, and gallery photos', () => {
  const royal = parseShuckItem(royalHtml, ROYAL);
  assertEquals(royal?.forSale, true);
  assertEquals(royal?.title, 'Audemars Royal Oak 15300ST FULL SET WOW');
  assertEquals(royal?.year, 2009);
  assertEquals(royal?.caseSizeMm, 39);
  assertEquals(royal?.priceCents, 3_550_000);
  assertEquals(royal?.currency, 'EUR');
  assertEquals(royal?.text.includes('DIAL: Black waffle luminous dial, steel luminous hands'), true);
  assertEquals(royal?.text.includes('CASE: Stainless steel watch case with integrated bracelet'), true);
  assertEquals(royal?.text.includes('DIAMETER: 39mm'), true);
  assertEquals(royal?.text.includes('MOVEMENT: High grade, automatic movement, AP calibre 3120'), true);
  assertEquals(royal?.text.includes('CONDITION:'), true);
  assertEquals(royal?.text.includes('PRICE: 35500€'), true);
  assertEquals(royal?.text.includes('Case size: 39mm'), true);
  assertEquals(caseWidthMm(royal?.title ?? '', royal?.text), 39);
  assertEquals((royal?.photoUrls.length ?? 0) >= 3, true);
  assertEquals(royal?.photoUrls.every((url) => url.startsWith('https://shucktheoyster.b-cdn.net/')), true);
  assertEquals(royal?.photoUrls.some((url) => /-\d+x\d+\./.test(url)), false);
  assertEquals(new Set(royal?.photoUrls).size, royal?.photoUrls.length);

  const sold = parseShuckItem(soldHtml, SOLD);
  assertEquals(sold?.forSale, false);
});

Deno.test('the walker stops at 404 and does not open sold or parts cards', async () => {
  const seen: string[] = [];
  const read = await fetchShuckItems(`${ORIGIN}/`, 20, 1, {
    pause,
    budgetMs: 60_000,
    fetchText: (url) => {
      seen.push(url.pathname);
      if (url.pathname === '/robots.txt') return Promise.resolve(respond(robotsTxt));
      if (url.pathname === '/portfolio-category/vintage-watches/') return Promise.resolve(respond(listHtml));
      if (url.pathname === '/portfolio-category/vintage-watches/page/2/') return Promise.resolve(respond(page4Html));
      if (url.pathname === '/portfolio-category/vintage-watches/page/3/') return Promise.resolve(respond('gone', 404));
      if (url.toString() === ROYAL) return Promise.resolve(respond(royalHtml));
      if (url.pathname.startsWith('/portfolio/')) return Promise.resolve(respond(royalHtml));
      return Promise.resolve(respond('missing', 404));
    },
  });
  assertEquals(seen.includes('/portfolio/audemars-vintage-dress-watch-wow-2/'), false);
  assertEquals(seen.includes('/portfolio/patek-philippe-aquanaut-5065-dial/'), false);
  assertEquals(seen.includes('/portfolio-category/vintage-watches/page/3/'), true);
  assertEquals(read?.complete, true);
  assertEquals(read?.items.some((item) => item.externalId === 'shuck:audemars-royal-oak-15300st-full-set-wow'), true);
  assertEquals(read?.items.every((item) => item.currency === 'EUR' && item.priceCents != null), true);
  assertEquals(read?.skipped.some((row) => row.reason === 'sold'), true);
  assertEquals(read?.skipped.some((row) => row.reason === 'parts'), true);
});

Deno.test('robots.txt, crawl-delay, and a short budget stop or checkpoint the read', async () => {
  await assertRejects(
    () =>
      fetchShuckItems(ORIGIN, 5, 1, {
        pause,
        fetchText: (url) => {
          if (url.pathname === '/robots.txt') {
            return Promise.resolve(respond('User-agent: *\nDisallow: /portfolio-category/\n'));
          }
          return Promise.resolve(respond(listHtml));
        },
      }),
    CatalogueRefused,
  );

  const delayed: string[] = [];
  await assertRejects(
    () =>
      fetchShuckItems(ORIGIN, 5, 1, {
        pause,
        budgetMs: 2_000,
        fetchText: (url) => {
          delayed.push(url.pathname);
          return Promise.resolve(respond('User-agent: *\nCrawl-delay: 11\nAllow: /\n'));
        },
      }),
    CatalogueRefused,
  );
  assertEquals(delayed, ['/robots.txt']);

  const calls: string[] = [];
  const checkpoint = await fetchShuckItems(ORIGIN, 5, 1, {
    pause,
    budgetMs: 500,
    startPage: 4,
    fetchText: (url) => {
      calls.push(url.pathname);
      if (url.pathname === '/robots.txt') return Promise.resolve(respond(robotsTxt));
      throw new Error(`fetched ${url.pathname}`);
    },
  });
  assertEquals(checkpoint?.recognized, true);
  assertEquals(checkpoint?.complete, false);
  assertEquals(checkpoint?.nextPage, 4);
  assertEquals(checkpoint?.items, []);
  assertEquals(calls, ['/robots.txt']);
});

Deno.test('a 429 on a Shuck product page is retried and then kept', async () => {
  let hits = 0;
  const read = await fetchShuckItems(ORIGIN, 5, 1, {
    pause,
    budgetMs: 60_000,
    fetchText: (url) => {
      if (url.pathname === '/robots.txt') return Promise.resolve(respond(robotsTxt));
      if (url.pathname === '/portfolio-category/vintage-watches/') return Promise.resolve(respond(listHtml));
      if (url.pathname === '/portfolio-category/vintage-watches/page/2/') return Promise.resolve(respond('gone', 404));
      if (url.toString() === ROYAL) {
        hits += 1;
        if (hits === 1) return Promise.resolve(respond('slow down', 429));
        return Promise.resolve(respond(royalHtml));
      }
      if (url.pathname.startsWith('/portfolio/')) return Promise.resolve(respond(royalHtml));
      return Promise.resolve(respond('missing', 404));
    },
  });
  assertEquals(hits, 2);
  assertEquals(read?.items.some((item) => item.externalId === 'shuck:audemars-royal-oak-15300st-full-set-wow'), true);
});

Deno.test('Shuck the Oyster claims shucktheoyster.com before WooCommerce', async () => {
  const calls: string[] = [];
  const read = await adapterItems(`${ORIGIN}/portfolio-category/vintage-watches/`, 5, 1, {
    pause,
    budgetMs: 60_000,
    maxPages: 1,
    fetchText: (url) => {
      calls.push(url.pathname);
      if (url.pathname === '/robots.txt') return Promise.resolve(respond(robotsTxt));
      if (url.pathname === '/portfolio-category/vintage-watches/') return Promise.resolve(respond(listHtml));
      if (url.pathname === '/portfolio-category/vintage-watches/page/2/') return Promise.resolve(respond('gone', 404));
      if (url.toString() === ROYAL) return Promise.resolve(respond(royalHtml));
      return Promise.resolve(respond('', 404));
    },
  });
  assertEquals(read?.provider, 'shuck');
  assertEquals(calls.includes('/wp-json/wc/store/v1/products'), false);
  let called = 0;
  const other = await fetchShuckItems('https://example.com', 5, 1, {
    pause,
    fetchText: () => {
      called += 1;
      return Promise.resolve(respond(''));
    },
  });
  assertEquals(other, null);
  assertEquals(called, 0);
});
