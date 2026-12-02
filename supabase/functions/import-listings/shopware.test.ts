import { assertEquals } from 'jsr:@std/assert@1';

import { adapterItems } from './catalog.ts';
import listingHtml from './fixtures/shopware/listing.html' with { type: 'text' };
import productHtml from './fixtures/shopware/product.html' with { type: 'text' };
import robotsTxt from './fixtures/shopware/robots.txt' with { type: 'text' };
import soldHtml from './fixtures/shopware/sold.html' with { type: 'text' };
import { policyFromRobotsResponse } from './robots.ts';
import {
  fetchShopwareItems,
  parseShopwareListing,
  parseShopwareProduct,
} from './shopware.ts';
import type { TextResponse } from './source.ts';

const ORIGIN = 'https://antique-watches.de';
const LIVE = `${ORIGIN}/Certina-sehr-schoene-antike-Herrenuhr-ca.-1967-Kaliber-28-16-Ref-7101-049/16707`;
const SECOND = `${ORIGIN}/Omega-Seamaster-von-1972/20294`;
const SOLD = `${ORIGIN}/TISSOT-SEASTAR-KLASSISCHE-HERRENUHR-VON-1969/12719`;

function pause(): Promise<void> {
  return Promise.resolve();
}

Deno.test('a Herrenuhren page yields the watch cards and the last ?p= page', () => {
  const parsed = parseShopwareListing(listingHtml, `${ORIGIN}/Herrenuhren/`);
  assertEquals(parsed.lastPage, 2);
  assertEquals(
    parsed.cards.map((card) => ({ url: card.url, title: card.title, productId: card.productId })),
    [
      {
        url: LIVE,
        title: 'Certina  - sehr schöne antike Herrenuhr ca. 1967 - Kaliber 28-16 - Ref 7101 049',
        productId: '019a77b14e87730d9530b34e45cab10b',
      },
      {
        url: SECOND,
        title: 'Omega Seamaster von 1972',
        productId: '019a77b14e87730d9530b34e45cab10c',
      },
    ],
  );
});

Deno.test('a live product page is for sale in EUR with the stock number and full-size photos', () => {
  const product = parseShopwareProduct(productHtml, LIVE);
  assertEquals(product?.title, 'Certina  - sehr schöne antike Herrenuhr ca. 1967 - Kaliber 28-16 - Ref 7101 049');
  assertEquals(product?.stockNumber, '16707');
  assertEquals(product?.brand, 'Certina');
  assertEquals(product?.priceCents, 49300);
  assertEquals(product?.currency, 'EUR');
  assertEquals(product?.forSale, true);
  assertEquals(product?.text.includes('von 1967'), true);
  assertEquals(product?.photoUrls, [
    'https://antique-watches.de/media/aa/8e/7b/1762944699/019a77b149ca70cea89eb754dce9574e.jpg',
    'https://antique-watches.de/media/31/b6/19/1762944699/second.jpg',
  ]);
});

Deno.test('a sold product page keeps the EUR price and is not for sale', () => {
  const product = parseShopwareProduct(soldHtml, SOLD);
  assertEquals(product?.title, 'Tissot Seastar (1969) – verkauft');
  assertEquals(product?.stockNumber, '12719');
  assertEquals(product?.priceCents, 39200);
  assertEquals(product?.currency, 'EUR');
  assertEquals(product?.forSale, false);
  assertEquals(product?.photoUrls.length, 3);
});

Deno.test('only ?p= pagination is allowed on antique-watches.de', () => {
  const policy = policyFromRobotsResponse(200, robotsTxt);
  assertEquals(policy.allows(new URL(`${ORIGIN}/Herrenuhren/`)), true);
  assertEquals(policy.allows(new URL(`${ORIGIN}/Herrenuhren/?p=2`)), true);
  assertEquals(policy.allows(new URL(`${ORIGIN}/Herrenuhren/?format=json`)), false);
  assertEquals(policy.allows(new URL(`${ORIGIN}/sitemap.xml`)), true);
});

function respond(body: string, status = 200): TextResponse {
  return { status, body };
}

Deno.test('the walker reads both watch categories and skips parts and the sitemap', async () => {
  const seen: string[] = [];
  const pages = new Map<string, TextResponse>([
    [`${ORIGIN}/robots.txt`, respond(robotsTxt)],
    [
      `${ORIGIN}/Herrenuhren/`,
      respond(`
        <a href="${ORIGIN}/Ersatzteile/Zeigersatz-NOS/55">Zeigersatz</a>
        <a href="${ORIGIN}/sitemap.xml">sitemap</a>
        <a data-page="2" href="?p=2"></a>
        <div data-product-information="{&quot;id&quot;:&quot;1&quot;,&quot;name&quot;:&quot;Certina&quot;}">
          <a href="${LIVE}" title="Certina Herrenuhr ca. 1967"></a>
        </div>
      `),
    ],
    [
      `${ORIGIN}/Herrenuhren/?p=2`,
      respond(`
        <div data-product-information="{&quot;id&quot;:&quot;2&quot;,&quot;name&quot;:&quot;Omega&quot;}">
          <a href="${SECOND}" title="Omega Seamaster von 1972"></a>
        </div>
      `),
    ],
    [
      `${ORIGIN}/Damenuhren/`,
      respond(`
        <a data-page="1" href="?p=1"></a>
        <div data-product-information="{&quot;id&quot;:&quot;3&quot;,&quot;name&quot;:&quot;Tissot&quot;}">
          <a href="${SOLD}" title="Tissot Seastar (1969) – verkauft"></a>
        </div>
      `),
    ],
    [LIVE, respond(productHtml)],
    [SECOND, respond(productHtml.replace('16707', '20294').replace('Certina', 'Omega'))],
    [SOLD, respond(soldHtml)],
  ]);

  const read = await fetchShopwareItems(ORIGIN, 100, 1, {
    pause,
    fetchText: (url) => {
      seen.push(url.toString());
      return Promise.resolve(pages.get(url.toString()) ?? null);
    },
  });

  assertEquals(seen.some((url) => url.toLowerCase().includes('ersatzteile')), false);
  assertEquals(seen.some((url) => url.includes('sitemap')), false);
  assertEquals(seen.filter((url) => url.includes('?')).every((url) => url.includes('?p=')), true);
  assertEquals(
    seen.filter((url) => !url.endsWith('/robots.txt')),
    [
      `${ORIGIN}/Herrenuhren/`,
      `${ORIGIN}/Herrenuhren/?p=2`,
      `${ORIGIN}/Damenuhren/`,
      LIVE,
      SECOND,
      SOLD,
    ],
  );
  assertEquals(read?.complete, true);
  assertEquals(read?.nextPage, undefined);
  assertEquals(read?.items.map((item) => item.externalId), [
    'shopware:16707',
    'shopware:20294',
    'shopware:12719',
  ]);
  assertEquals(read?.items[0]?.priceCents, 49300);
  assertEquals(read?.items[0]?.currency, 'EUR');
  assertEquals(read?.items[0]?.available, true);
  assertEquals(read?.items[2]?.available, false);
  assertEquals(read?.items[2]?.priceCents, 39200);
});

Deno.test('a failed product page stops the read at that watch', async () => {
  const pages = new Map<string, TextResponse>([
    [`${ORIGIN}/robots.txt`, respond(robotsTxt)],
    [
      `${ORIGIN}/Herrenuhren/`,
      respond(`
        <a data-page="1"></a>
        <div data-product-information="{&quot;id&quot;:&quot;1&quot;,&quot;name&quot;:&quot;Certina&quot;}">
          <a href="${LIVE}" title="Certina Herrenuhr ca. 1967"></a>
        </div>
        <div data-product-information="{&quot;id&quot;:&quot;2&quot;,&quot;name&quot;:&quot;Omega&quot;}">
          <a href="${SECOND}" title="Omega Seamaster von 1972"></a>
        </div>
      `),
    ],
    [`${ORIGIN}/Damenuhren/`, respond('<a data-page="1"></a>')],
    [LIVE, respond(productHtml)],
    [SECOND, { status: 500, body: '' }],
  ]);
  const read = await fetchShopwareItems(ORIGIN, 100, 1, {
    pause,
    fetchText: (url) => Promise.resolve(pages.get(url.toString()) ?? null),
  });
  assertEquals(read?.complete, false);
  assertEquals(read?.nextPage, 2);
  assertEquals(read?.items.map((item) => item.externalId), ['shopware:16707']);
});

Deno.test('maxPages 1 reads the shop and maxPages 8 stops after eight products', async () => {
  const cards = Array.from({ length: 9 }, (_, index) => {
    const id = 10000 + index;
    return `<div data-product-information="{&quot;id&quot;:&quot;${id}&quot;,&quot;name&quot;:&quot;Watch ${id}&quot;}"><a href="${ORIGIN}/watch/${id}" title="Omega Herrenuhr von 196${index % 10}"></a></div>`;
  }).join('');
  const fetched: string[] = [];
  const read = await fetchShopwareItems(ORIGIN, 100, 1, {
    pause,
    maxPages: 8,
    fetchText: (url) => {
      fetched.push(url.toString());
      if (url.pathname === '/robots.txt') return Promise.resolve(respond(robotsTxt));
      if (url.pathname === '/Herrenuhren/') return Promise.resolve(respond(`<a data-page="1"></a>${cards}`));
      if (url.pathname === '/Damenuhren/') return Promise.resolve(respond('<a data-page="1"></a>'));
      const id = url.pathname.split('/').pop();
      return Promise.resolve(
        respond(
          `<meta property="og:title" content="Omega Herrenuhr von 1960 | ${id}"><meta property="product:price:amount" content="1000"><meta property="product:price:currency" content="EUR"><meta property="product:brand" content="Omega"><img class="gallery-slider-image" data-full-image="${ORIGIN}/media/${id}.jpg"><button class="btn-buy"></button>`,
        ),
      );
    },
  });
  assertEquals(read?.complete, false);
  assertEquals(read?.nextPage, 9);
  assertEquals(read?.items.length, 8);
  assertEquals(fetched.filter((url) => /\/watch\//.test(url)).length, 8);

  const whole = await fetchShopwareItems(ORIGIN, 100, 1, {
    pause,
    maxPages: 1,
    fetchText: (url) => {
      if (url.pathname === '/robots.txt') return Promise.resolve(respond(robotsTxt));
      if (url.pathname === '/Herrenuhren/') return Promise.resolve(respond(`<a data-page="1"></a>${cards}`));
      if (url.pathname === '/Damenuhren/') return Promise.resolve(respond('<a data-page="1"></a>'));
      const id = url.pathname.split('/').pop();
      return Promise.resolve(
        respond(
          `<meta property="og:title" content="Omega Herrenuhr von 1960 | ${id}"><meta property="product:price:amount" content="1000"><meta property="product:price:currency" content="EUR"><meta property="product:brand" content="Omega"><img class="gallery-slider-image" data-full-image="${ORIGIN}/media/${id}.jpg"><button class="btn-buy"></button>`,
        ),
      );
    },
  });
  assertEquals(whole?.complete, true);
  assertEquals(whole?.items.length, 9);
});

Deno.test('another host is not Shopware and is not fetched', async () => {
  let called = 0;
  const read = await fetchShopwareItems('https://example.com', 10, 1, {
    pause,
    fetchText: () => {
      called += 1;
      return Promise.resolve(respond(''));
    },
  });
  assertEquals(read, null);
  assertEquals(called, 0);
});

Deno.test('Disallow /*? does not 502 before Shopware reads the catalogue', async () => {
  const calls: string[] = [];
  const read = await adapterItems(ORIGIN, 10, 1, {
    maxPages: 1,
    pause,
    fetchText: (url) => {
      calls.push(`${url.pathname}${url.search}`);
      if (url.pathname === '/robots.txt') return Promise.resolve(respond(robotsTxt));
      if (url.pathname === '/Herrenuhren/') {
        return Promise.resolve(respond(`
          <a data-page="1"></a>
          <div data-product-information="{&quot;id&quot;:&quot;1&quot;,&quot;name&quot;:&quot;Certina&quot;}">
            <a href="${LIVE}" title="Certina Herrenuhr ca. 1967"></a>
          </div>
        `));
      }
      if (url.pathname === '/Damenuhren/') return Promise.resolve(respond('<a data-page="1"></a>'));
      if (url.pathname === '/products.json') {
        return Promise.resolve(respond('not json', 200));
      }
      if (url.toString() === LIVE) return Promise.resolve(respond(productHtml));
      return Promise.resolve(null);
    },
  });
  assertEquals(read?.provider, 'shopware');
  assertEquals(read?.items.map((item) => item.externalId), ['shopware:16707']);
  assertEquals(read?.items[0]?.currency, 'EUR');
  assertEquals(calls.some((call) => call.startsWith('/products.json')), false);
});
