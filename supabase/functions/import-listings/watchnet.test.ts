import { assertEquals } from 'jsr:@std/assert@1';

import { adapterItems } from './catalog.ts';
import { caseWidthMm } from './caseWidth.ts';
import { refinishedDialHold } from './dial.ts';
import homeHtml from './fixtures/watchnet/home.html' with { type: 'text' };
import itemHtml from './fixtures/watchnet/item.html' with { type: 'text' };
import listingHtml from './fixtures/watchnet/listing.html' with { type: 'text' };
import robotsTxt from './fixtures/watchnet/robots.txt' with { type: 'text' };
import soldHtml from './fixtures/watchnet/sold.html' with { type: 'text' };
import { modernHold } from './modern.ts';
import { quartzHold, undatedHold } from './undated.ts';
import type { TextResponse } from './source.ts';
import {
  fetchWatchnetItems,
  parseWatchnetItem,
  parseWatchnetListing,
} from './watchnet.ts';

const ORIGIN = 'https://www.watchnet.co.jp';
const LIVE = `${ORIGIN}/en/item/view/6801`;
const CONSIGNED = `${ORIGIN}/en/item/view/6812`;
const PAGE_TWO = `${ORIGIN}/en/item/view/7001`;

function pause(): Promise<void> {
  return Promise.resolve();
}

function respond(body: string, status = 200): TextResponse {
  return { status, body };
}

Deno.test('a sell list yields the cards and the last page', () => {
  const parsed = parseWatchnetListing(listingHtml, `${ORIGIN}/en/item/index/14/sell_state:sell`);
  assertEquals(parsed.lastPage, 3);
  assertEquals(
    parsed.cards.map((card) => ({
      viewId: card.viewId,
      url: card.url,
      badges: card.badges,
      priceYens: card.priceYens,
    })),
    [
      { viewId: '6801', url: LIVE, badges: [], priceYens: [880000, 792000, 720000] },
      { viewId: '6812', url: CONSIGNED, badges: ['consigned'], priceYens: [330000, 300000] },
      { viewId: '6777', url: `${ORIGIN}/en/item/view/6777`, badges: ['sold'], priceYens: [] },
      { viewId: '6772', url: `${ORIGIN}/en/item/view/6772`, badges: ['hold'], priceYens: [] },
      { viewId: '6783', url: `${ORIGIN}/en/item/view/6783`, badges: [], priceYens: [] },
      { viewId: '6531', url: `${ORIGIN}/en/item/view/6531`, badges: ['consigned'], priceYens: [] },
    ],
  );
});

Deno.test('an item page keeps the with-tax yen, the decade, the case size, and the large photos', () => {
  const product = parseWatchnetItem(itemHtml, LIVE);
  assertEquals(product?.title, '1940s Longines Cal.12.68z Stainless Steel 35mm Big Calatrava Silver dial (Mint condition)');
  assertEquals(product?.brand, 'Longines');
  assertEquals(product?.year, 1940);
  assertEquals(product?.decade, true);
  assertEquals(product?.caseSizeMm, 35);
  assertEquals(product?.priceCents, 79_200_000);
  assertEquals(product?.currency, 'JPY');
  assertEquals(product?.forSale, true);
  assertEquals(product?.status, 'sale');
  assertEquals(product?.photoUrls, [
    `${ORIGIN}/media/8/3/0/6/8/83068_1000x999.jpg`,
    `${ORIGIN}/media/8/3/0/6/9/83069_1240x888.jpg`,
    `${ORIGIN}/media/8/3/0/7/4/83074_1240x885.jpg`,
  ]);
  assertEquals(product?.text.includes('Year: 1940'), true);
  assertEquals(product?.text.includes('1940s'), true);
  assertEquals(product?.text.includes('Case size: 35mm'), true);
  assertEquals(product?.text.includes('Dial: Original'), true);
  assertEquals(
    undatedHold({ title: product?.title ?? '', text: product?.text, year: product?.year, sourceUrl: LIVE }),
    false,
  );
  assertEquals(refinishedDialHold({ title: product?.title ?? '', text: product?.text ?? '' }), false);
  assertEquals(modernHold({ title: product?.title ?? '', brand: product?.brand, year: product?.year }), false);
});

Deno.test('a 30mm caliber in the title yields to the case size field', () => {
  const html = itemHtml
    .replace(
      '1940s Longines Cal.12.68z Stainless Steel 35mm Big Calatrava Silver dial (Mint condition)',
      '1950s Omega "30mm Caliber" rare 37mm oversize case with Honeycomb dial in S.Steel',
    )
    .replace('<td>Round</td>', '<td>30mm Caliber</td>')
    .replace('<td>35mm</td>', '<td>37.5mm</td>');
  const product = parseWatchnetItem(html, LIVE);
  assertEquals(product?.text.includes('Case size: 37.5mm'), true);
  assertEquals(product?.caseSizeMm, 37.5);
  assertEquals(caseWidthMm(product?.title ?? '', product?.text), 37.5);
});

Deno.test('a rectangular case size uses the smaller side', () => {
  const html = itemHtml
    .replace(
      '1940s Longines Cal.12.68z Stainless Steel 35mm Big Calatrava Silver dial (Mint condition)',
      '1940s Omega rectangular steel',
    )
    .replace('<td>35mm</td>', '<td>22x38mm</td>');
  const wide = parseWatchnetItem(html, LIVE);
  assertEquals(wide?.caseSizeMm, 22);
  assertEquals(caseWidthMm(wide?.title ?? '', wide?.text), 22);
  const tall = parseWatchnetItem(html.replace('<td>22x38mm</td>', '<td>38x22mm</td>'), LIVE);
  assertEquals(tall?.caseSizeMm, 22);
  assertEquals(caseWidthMm(tall?.title ?? '', tall?.text), 22);
});

Deno.test('a specific year and a decimal case size are kept', () => {
  const html = itemHtml
    .replace('<td>1940s</td>', '<td>1968</td>')
    .replace('<td>35mm</td>', '<td>37.5mm</td>')
    .replace('Manual winding', 'Quartz');
  const product = parseWatchnetItem(html, LIVE);
  assertEquals(product?.year, 1968);
  assertEquals(product?.decade, false);
  assertEquals(product?.caseSizeMm, 37.5);
  assertEquals(quartzHold({ title: product?.title ?? '', text: product?.text, year: product?.year }), false);
  const later = parseWatchnetItem(html.replace('1968', '1986'), LIVE);
  assertEquals(later?.year, 1986);
  assertEquals(quartzHold({ title: later?.title ?? '', text: later?.text, year: later?.year }), true);
});

Deno.test('a sold page has no price and is not for sale', () => {
  const product = parseWatchnetItem(soldHtml, `${ORIGIN}/en/item/view/6777`);
  assertEquals(product?.status, 'sold');
  assertEquals(product?.forSale, false);
  assertEquals(product?.priceCents, null);
  assertEquals(product?.year, 1940);
  assertEquals(product?.caseSizeMm, 35);
});

Deno.test('a four-digit stock number does not date an undated watch', () => {
  const product = parseWatchnetItem(
    `<h1 class="content-itemdetail__ttl">Longines Round Silver dial</h1>
     <table class="content-itemdetail__table">
       <tr><th>Manufacturer</th><td>Longines</td></tr>
       <tr><th>Year of Manufacture</th><td>---</td></tr>
       <tr><th>Product no.</th><td>A-7565</td></tr>
     </table>`,
    LIVE,
  );
  assertEquals(product?.productNo, 'A-7565');
  assertEquals(product?.year, null);
  assertEquals(
    undatedHold({ title: product?.title ?? '', text: product?.text, year: product?.year, sourceUrl: LIVE }),
    true,
  );
});

Deno.test('a priced item badged consigned and hold is on hold', () => {
  const product = parseWatchnetItem(
    itemHtml.replace(
      '<div class="content-itemdetail">',
      '<div class="content-itemdetail"><p class="content-itemdetail__cat content-itemdetail__cat--consigned">CONSIGNED</p><p class="content-itemdetail__cat content-itemdetail__cat--hold">HOLD</p>',
    ),
    LIVE,
  );
  assertEquals(product?.priceCents, 79_200_000);
  assertEquals(product?.status, 'hold');
  assertEquals(product?.forSale, false);
});

Deno.test('a refinished dial is visible to the existing hold', () => {
  const product = parseWatchnetItem(itemHtml.replace('<td>Original</td>', '<td>Refinished</td>'), LIVE);
  assertEquals(product?.text.includes('Dial: Refinished'), true);
  assertEquals(refinishedDialHold({ title: product?.title ?? '', text: product?.text ?? '' }), true);
});

function itemBody(viewId: string, extra = ''): string {
  return itemHtml
    .replace('content-itemdetail__ttl">', `content-itemdetail__ttl">${extra}`)
    .replace(/\/item\/view\/6801/g, `/item/view/${viewId}`);
}

Deno.test('the walker pages the sell list, skips unsellable cards, and never requests /media/', async () => {
  const seen: string[] = [];
  const pageTwo = `
    <li class="list-item__item">
      <a href="${PAGE_TWO}" class="list-item__card">
        <p class="list-item__ttl">1930s Longines from page 2</p>
        <p class="list-item__price-number">&yen;100,000</p>
      </a>
    </li>
  `;
  const straps = `
    <li class="list-item__item">
      <a href="${ORIGIN}/en/item/view/8001" class="list-item__card">
        <p class="list-item__ttl">Calf strap</p>
        <p class="list-item__price-number">&yen;12,000</p>
      </a>
    </li>
    <li class="list-item__item">
      <a href="${ORIGIN}/en/item/view/8002" class="list-item__card">
        <span class="list-item__cat list-item__cat--consigned">CONSIGNED</span>
        <p class="list-item__ttl">Buckle on consignment</p>
      </a>
    </li>
  `;
  const pages = new Map<string, TextResponse>([
    [`${ORIGIN}/robots.txt`, respond(robotsTxt)],
    [`${ORIGIN}/en/`, respond(homeHtml)],
    [`${ORIGIN}/en/item/index/14/sell_state:sell`, respond(listingHtml)],
    [
      `${ORIGIN}/en/item/index/14/sell_state:sell/page:2/sort:CatalogBox.datetime5/direction:desc`,
      respond(pageTwo),
    ],
    [
      `${ORIGIN}/en/item/index/14/sell_state:sell/page:3/sort:CatalogBox.datetime5/direction:desc`,
      respond('<ul class="list-item"></ul>'),
    ],
    [`${ORIGIN}/en/item/index/19/sell_state:sell`, respond(straps)],
    [LIVE, respond(itemHtml)],
    [CONSIGNED, respond(itemHtml.replace('<div class="content-itemdetail">', '<div class="content-itemdetail"><p class="content-itemdetail__cat content-itemdetail__cat--consigned">CONSIGNED</p>'))],
    [PAGE_TWO, respond(itemBody('7001'))],
    [`${ORIGIN}/en/item/view/8001`, respond(itemBody('8001', 'Calf strap ').replace('Longines', 'Private Eyes'))],
  ]);
  const read = await fetchWatchnetItems(`${ORIGIN}/en/`, 100, 1, {
    pause,
    fetchText: (url) => {
      seen.push(url.pathname);
      assertEquals(url.pathname.startsWith('/media/'), false);
      return Promise.resolve(pages.get(url.toString()) ?? null);
    },
  });
  assertEquals(seen.some((path) => path.startsWith('/media/')), false);
  assertEquals(seen.includes('/en/item/view/6777'), false);
  assertEquals(seen.includes('/en/item/view/6772'), false);
  assertEquals(seen.includes('/en/item/view/6783'), false);
  assertEquals(seen.includes('/en/item/view/6531'), false);
  assertEquals(seen.includes('/en/item/view/8002'), false);
  assertEquals(seen.includes('/en/item/index/14/sell_state:sell/page:2/sort:CatalogBox.datetime5/direction:desc'), true);
  assertEquals(read?.complete, true);
  assertEquals(read?.items.map((item) => item.externalId), [
    'watchnet:6801',
    'watchnet:6812',
    'watchnet:7001',
    'watchnet:8001',
  ]);
  assertEquals(read?.items[0]?.priceCents, 79_200_000);
  assertEquals(read?.items[0]?.currency, 'JPY');
  assertEquals(read?.items[0]?.photoUrls[0], `${ORIGIN}/media/8/3/0/6/8/83068_1000x999.jpg`);
  assertEquals(read?.items[3]?.holdReason, 'strap');
  assertEquals(read?.skipped.map((row) => row.reason), ['sold', 'hold', 'no price', 'consigned with no price', 'consigned with no price']);
});

Deno.test('a pocket watch is held and a hold or unpriced item page is skipped', async () => {
  const pocket = `${ORIGIN}/en/item/view/6527`;
  const held = `${ORIGIN}/en/item/view/1`;
  const pages = new Map<string, string>([
    ['/robots.txt', robotsTxt],
    ['/en/', '<a href="/en/item/index/11">CARTIER</a>'],
    [
      '/en/item/index/11/sell_state:sell',
      `<li class="list-item__item"><a href="${pocket}"><p class="list-item__ttl">1920s Pocket Watch</p><p class="list-item__price-number">&yen;50,000</p></a></li>
       <li class="list-item__item"><a href="${held}"><p class="list-item__ttl">Looks priced</p><p class="list-item__price-number">&yen;10,000</p></a></li>`,
    ],
  ]);
  const read = await fetchWatchnetItems(ORIGIN, 10, 1, {
    pause,
    fetchText: (url) => {
      if (url.pathname === '/en/item/view/6527') {
        return Promise.resolve(respond(itemBody('6527', '1920s European Pocket Watch ')));
      }
      if (url.pathname === '/en/item/view/1') {
        return Promise.resolve(respond(soldHtml.replace('sold', 'hold').replace('--sold', '--hold')));
      }
      return Promise.resolve(respond(pages.get(url.pathname) ?? ''));
    },
  });
  assertEquals(read?.items.map((item) => [item.externalId, item.holdReason]), [
    ['watchnet:6527', 'not_a_watch'],
  ]);
  assertEquals(read?.skipped.map((row) => row.reason), ['hold']);
});

Deno.test('maxPages 1 reads the shop and maxPages 8 stops after eight item pages', async () => {
  const cards = Array.from({ length: 9 }, (_, index) => {
    const id = 1000 + index;
    return `<li class="list-item__item"><a href="${ORIGIN}/en/item/view/${id}"><p class="list-item__ttl">Omega ${id}</p><p class="list-item__price-number">&yen;100,000</p></a></li>`;
  }).join('');
  const fetched: string[] = [];
  const fetchText = (url: URL) => {
    fetched.push(url.pathname);
    if (url.pathname === '/robots.txt') return Promise.resolve(respond(robotsTxt));
    if (url.pathname === '/en/') return Promise.resolve(respond('<a href="/en/item/index/7">OMEGA</a>'));
    if (url.pathname.endsWith('/sell_state:sell')) return Promise.resolve(respond(cards));
    const id = url.pathname.split('/').pop() ?? '';
    return Promise.resolve(respond(itemBody(id)));
  };
  const capped = await fetchWatchnetItems(ORIGIN, 100, 1, { pause, maxPages: 8, fetchText });
  assertEquals(capped?.complete, false);
  assertEquals(capped?.nextPage, 9);
  assertEquals(capped?.items.length, 8);
  assertEquals(fetched.filter((path) => path.startsWith('/en/item/view/')).length, 8);

  const whole = await fetchWatchnetItems(ORIGIN, 100, 1, { pause, maxPages: 1, fetchText });
  assertEquals(whole?.complete, true);
  assertEquals(whole?.items.length, 9);
  assertEquals(whole?.nextPage, undefined);
});

Deno.test('a Watchnet read resumes at the next item and does not fetch the pages it already opened', async () => {
  const cards = Array.from({ length: 6 }, (_, index) => {
    const id = 2000 + index;
    return `<li class="list-item__item"><a href="${ORIGIN}/en/item/view/${id}"><p class="list-item__ttl">Omega ${id}</p><p class="list-item__price-number">&yen;100,000</p></a></li>`;
  }).join('');
  const fetchText = (url: URL) => {
    if (url.pathname === '/robots.txt') return Promise.resolve(respond(robotsTxt));
    if (url.pathname === '/en/') return Promise.resolve(respond('<a href="/en/item/index/7">OMEGA</a>'));
    if (url.pathname.endsWith('/sell_state:sell')) return Promise.resolve(respond(cards));
    const id = url.pathname.split('/').pop() ?? '';
    return Promise.resolve(respond(itemBody(id)));
  };
  const firstPages: string[] = [];
  const first = await fetchWatchnetItems(ORIGIN, 100, 1, {
    pause,
    maxPages: 2,
    fetchText: (url) => {
      firstPages.push(url.pathname);
      return fetchText(url);
    },
  });
  assertEquals(first?.complete, false);
  assertEquals(first?.nextPage, 3);
  assertEquals(first?.items.map((item) => item.externalId), ['watchnet:2000', 'watchnet:2001']);

  const secondPages: string[] = [];
  const second = await fetchWatchnetItems(ORIGIN, 100, 1, {
    pause,
    startPage: first?.nextPage,
    maxPages: 2,
    fetchText: (url) => {
      secondPages.push(url.pathname);
      return fetchText(url);
    },
  });
  assertEquals(second?.complete, false);
  assertEquals(second?.nextPage, 5);
  assertEquals(second?.items.map((item) => item.externalId), ['watchnet:2002', 'watchnet:2003']);
  assertEquals(secondPages.includes('/en/item/view/2000'), false);
  assertEquals(secondPages.includes('/en/item/view/2001'), false);
  assertEquals(firstPages.includes('/en/item/index/7/sell_state:sell'), true);
  assertEquals(secondPages.includes('/en/item/index/7/sell_state:sell'), true);
});

Deno.test('watchnet claims the saved website before Shopify, and another host is not fetched', async () => {
  const calls: string[] = [];
  const read = await adapterItems('https://watchnet.co.jp', 5, 1, {
    maxPages: 1,
    pause,
    fetchText: (url) => {
      calls.push(url.pathname);
      assertEquals(url.origin, ORIGIN);
      if (url.pathname === '/robots.txt') return Promise.resolve(respond(robotsTxt));
      if (url.pathname === '/en/') return Promise.resolve(respond('<a href="/en/item/index/14">LONGINES</a>'));
      if (url.pathname.endsWith('/sell_state:sell')) {
        return Promise.resolve(
          respond(`<li class="list-item__item"><a href="${LIVE}"><p class="list-item__ttl">Longines</p><p class="list-item__price-number">&yen;792,000</p></a></li>`),
        );
      }
      if (url.toString() === LIVE) return Promise.resolve(respond(itemHtml));
      return Promise.resolve({ status: 404, body: '' });
    },
  });
  assertEquals(read?.provider, 'watchnet');
  assertEquals(read?.items[0]?.externalId, 'watchnet:6801');
  assertEquals(calls.includes('/products.json'), false);

  let called = 0;
  const other = await fetchWatchnetItems('https://example.com', 5, 1, {
    pause,
    fetchText: () => {
      called += 1;
      return Promise.resolve(respond(''));
    },
  });
  assertEquals(other, null);
  assertEquals(called, 0);
});
