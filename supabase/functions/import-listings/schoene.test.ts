import { assertEquals, assertRejects } from 'jsr:@std/assert@1';

import { adapterItems } from './catalog.ts';
import { caseWidthMm } from './caseWidth.ts';
import jlcHtml from './fixtures/schoene/jlc.html' with { type: 'text' };
import listHtml from './fixtures/schoene/list.html' with { type: 'text' };
import listPage2Html from './fixtures/schoene/list-page2.html' with { type: 'text' };
import omegaHtml from './fixtures/schoene/omega.html' with { type: 'text' };
import robotsTxt from './fixtures/schoene/robots.txt' with { type: 'text' };
import { CatalogueRefused } from './robots.ts';
import { fetchSchoeneItems, parseSchoeneItem, parseSchoeneListing, schoeneHasNext } from './schoene.ts';
import type { TextResponse } from './source.ts';

const ORIGIN = 'https://www.schoenesammleruhren.de';
const LIST = `${ORIGIN}/uhren`;
const JLC = `${ORIGIN}/uhren/jaeger-le-coultre-18k-weissgold-diamanten-1956`;
const OMEGA = `${ORIGIN}/uhren/omega-seamaster-1967-automatik-kal-565`;

function pause(): Promise<void> {
  return Promise.resolve();
}

function respond(body: string, status = 200): TextResponse {
  return { status, body };
}

Deno.test('the saved /uhren pages list distinct watch cards and the next page', () => {
  const first = parseSchoeneListing(listHtml, LIST);
  const second = parseSchoeneListing(listPage2Html, `${LIST}?6d2242b6_page=2`);
  assertEquals(first?.length, 16);
  assertEquals(first?.[0]?.url, JLC);
  assertEquals(second?.length, 16);
  assertEquals(schoeneHasNext(listHtml, 1), true);
  assertEquals(schoeneHasNext(listPage2Html, 2), true);
  assertEquals(parseSchoeneListing('<html></html>', LIST), null);
});

Deno.test('a watch page yields maker, model, diameter, EUR price, and gallery photos', () => {
  const jlc = parseSchoeneItem(jlcHtml, JLC);
  assertEquals(jlc?.forSale, true);
  assertEquals(jlc?.id, '5122');
  assertEquals(jlc?.brand, 'Jaeger Le Coultre');
  assertEquals(jlc?.model, 'Ladies Watch');
  assertEquals(jlc?.year, 1956);
  assertEquals(jlc?.caseSizeMm, 15);
  assertEquals(jlc?.priceCents, 480_000);
  assertEquals(jlc?.currency, 'EUR');
  assertEquals(jlc?.text.includes('Year: 1956'), true);
  assertEquals(jlc?.text.includes('Case size: 15mm'), true);
  assertEquals(jlc?.text.includes('Marke: Jaeger Le Coultre'), true);
  assertEquals(jlc?.text.includes('Werk: Handaufzug, Backwinder'), true);
  assertEquals((jlc?.photoUrls.length ?? 0) >= 3, true);
  assertEquals(jlc?.photoUrls.every((url) => url.includes('610ba176bb95c68d0754c7d9')), true);
  assertEquals(jlc?.photoUrls.some((url) => url.includes('-p-')), false);
  assertEquals(jlc?.photoUrls.some((url) => /Armband/i.test(url)), false);
  assertEquals(new Set(jlc?.photoUrls).size, jlc?.photoUrls.length);

  const omega = parseSchoeneItem(omegaHtml, OMEGA);
  assertEquals(omega?.brand, 'Omega');
  assertEquals(omega?.model, 'Seamaster Ref. 166.010');
  assertEquals(omega?.year, 1967);
  assertEquals(omega?.caseSizeMm, 34);
  assertEquals(omega?.priceCents, 390_000);
  assertEquals(omega?.currency, 'EUR');
  assertEquals(caseWidthMm(omega?.title ?? '', omega?.text), 34);
  assertEquals((omega?.photoUrls.length ?? 0) >= 3, true);
});

Deno.test('the walker follows ?6d2242b6_page=N and opens each listed watch', async () => {
  const seen: string[] = [];
  const read = await fetchSchoeneItems(`${ORIGIN}/uhren`, 10_000, 1, {
    pause,
    budgetMs: 60_000,
    fetchText: (url) => {
      seen.push(`${url.pathname}${url.search}`);
      if (url.pathname === '/robots.txt') return Promise.resolve(respond(robotsTxt));
      if (url.pathname === '/uhren' && url.search === '') return Promise.resolve(respond(listHtml));
      if (url.search === '?6d2242b6_page=2') return Promise.resolve(respond(listPage2Html));
      if (url.search === '?6d2242b6_page=3') {
        return Promise.resolve(respond('<div class="collection-item-7"><a href="/uhren/omega-seamaster-1967-automatik-kal-565">x</a></div>'));
      }
      if (url.toString() === JLC) return Promise.resolve(respond(jlcHtml));
      if (url.pathname.startsWith('/uhren/')) return Promise.resolve(respond(omegaHtml));
      return Promise.resolve(respond('missing', 404));
    },
  });
  assertEquals(seen.includes('/uhren'), true);
  assertEquals(seen.includes('/uhren?6d2242b6_page=2'), true);
  assertEquals(seen.includes('/uhren?6d2242b6_page=3'), true);
  assertEquals(seen.includes('/sitemap.xml'), false);
  assertEquals(read?.complete, true);
  assertEquals(read?.items.some((item) => item.externalId === 'schoene:5122' && item.priceCents === 480_000), true);
  assertEquals(read?.items.every((item) => item.currency === 'EUR' && item.available), true);
});

Deno.test('robots.txt, crawl-delay, and a short budget stop or checkpoint the read', async () => {
  await assertRejects(
    () =>
      fetchSchoeneItems(ORIGIN, 5, 1, {
        pause,
        fetchText: (url) => {
          if (url.pathname === '/robots.txt') {
            return Promise.resolve(respond('User-agent: *\nDisallow: /uhren\n'));
          }
          return Promise.resolve(respond(listHtml));
        },
      }),
    CatalogueRefused,
  );

  const delayed: string[] = [];
  await assertRejects(
    () =>
      fetchSchoeneItems(ORIGIN, 5, 1, {
        pause,
        budgetMs: 2_000,
        fetchText: (url) => {
          delayed.push(url.pathname);
          return Promise.resolve(respond('User-agent: *\nCrawl-delay: 10\nAllow: /\n'));
        },
      }),
    CatalogueRefused,
  );
  assertEquals(delayed, ['/robots.txt']);

  const calls: string[] = [];
  const checkpoint = await fetchSchoeneItems(ORIGIN, 5, 1, {
    pause,
    budgetMs: 500,
    startPage: 3,
    fetchText: (url) => {
      calls.push(url.pathname);
      if (url.pathname === '/robots.txt') return Promise.resolve(respond(robotsTxt));
      throw new Error(`fetched ${url.pathname}`);
    },
  });
  assertEquals(checkpoint?.recognized, true);
  assertEquals(checkpoint?.complete, false);
  assertEquals(checkpoint?.nextPage, 3);
  assertEquals(checkpoint?.items, []);
  assertEquals(calls, ['/robots.txt']);
});

Deno.test('Schöne Sammleruhren claims schoenesammleruhren.de before Shopify', async () => {
  const calls: string[] = [];
  const read = await adapterItems(`${ORIGIN}/uhren`, 5, 1, {
    pause,
    budgetMs: 60_000,
    maxPages: 2,
    fetchText: (url) => {
      calls.push(`${url.pathname}${url.search}`);
      if (url.pathname === '/robots.txt') return Promise.resolve(respond(robotsTxt));
      if (url.pathname === '/uhren' && !url.search) return Promise.resolve(respond(listHtml));
      if (url.search === '?6d2242b6_page=2') return Promise.resolve(respond('<div class="w-dyn-empty">No items found.</div>'));
      if (url.toString() === JLC) return Promise.resolve(respond(jlcHtml));
      if (url.pathname.startsWith('/uhren/')) return Promise.resolve(respond(omegaHtml));
      return Promise.resolve(respond('', 404));
    },
  });
  assertEquals(read?.provider, 'schoene');
  assertEquals(read?.complete, false);
  assertEquals(read?.nextPage, 3);
  assertEquals(calls.includes('/products.json'), false);
  let called = 0;
  const other = await fetchSchoeneItems('https://example.com', 5, 1, {
    pause,
    fetchText: () => {
      called += 1;
      return Promise.resolve(respond(''));
    },
  });
  assertEquals(other, null);
  assertEquals(called, 0);
});
