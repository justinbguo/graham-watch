import { assertEquals, assertRejects } from 'jsr:@std/assert@1';

import { adapterItems } from './catalog.ts';
import { CatalogueRefused } from './robots.ts';
import { catalogueComplete, fetchText, USER_AGENT, type Json, type TextResponse } from './source.ts';
import { catalogueTitle, fetchShopifyItems, mapProduct, MAX_PAGES, SHOPIFY_PAUSE_MS } from './shopify.ts';

const ORIGIN = 'https://shop.com';

function product(fields: Record<string, unknown> = {}) {
  return {
    id: 1,
    title: 'Rolex Explorer 1016',
    handle: 'rolex-explorer-1016',
    vendor: 'Rolex',
    images: [{ src: 'https://cdn.shop.com/1.jpg' }],
    variants: [{ available: true, price: '19950.00', sku: 'CC-1016' }],
    ...fields,
  };
}

function kept(fields: Record<string, unknown> = {}, shopName: string | null = null) {
  const mapped = mapProduct(product(fields), ORIGIN, 'USD', shopName);
  return 'item' in mapped ? mapped.item : null;
}

function refused(fields: Record<string, unknown> = {}) {
  const mapped = mapProduct(product(fields), ORIGIN, 'USD');
  return 'skipped' in mapped ? mapped.skipped : null;
}

function held(fields: Record<string, unknown> = {}) {
  const mapped = mapProduct(product(fields), ORIGIN, 'USD');
  return 'item' in mapped ? mapped.item : null;
}

/* --------------------------------------------------------- product_type */

Deno.test('keeps a wristwatch filed under a parts and accessories breadcrumb', () => {
  const type = 'Jewelry & Watches > Watches, Parts & Accessories > Watches > Wristwatches';
  assertEquals(kept({ product_type: type })?.title, 'Rolex Explorer 1016');
  assertEquals(kept({ product_type: type })?.holdReason, undefined);
});

Deno.test('keeps a watch typed with the shop own taxonomy', () => {
  for (const type of ['DRESS', 'SPORT', 'DIVER', 'MILITARY/FIELD', 'PILOTS', 'FUNKY/RETRO']) {
    assertEquals(kept({ product_type: type })?.title, 'Rolex Explorer 1016', type);
  }
});

Deno.test('keeps an untyped product, because a blank field states nothing', () => {
  assertEquals(kept({ product_type: '' })?.title, 'Rolex Explorer 1016');
  assertEquals(kept({ product_type: null })?.title, 'Rolex Explorer 1016');
});

Deno.test('holds a strap the shop typed as a strap, and still refuses a sign', () => {
  assertEquals(held({ product_type: 'Straps' })?.holdReason, 'strap');
  assertEquals(refused({ product_type: 'SIGN' })?.reason, 'product type "SIGN" is not a watch');
  assertEquals(refused({ product_type: 'Sunglasses' }) !== null, true);
});

// The word "watch" earns a type nothing. These are the three most common
// non-watch types a watch dealer has, and all three contain it.
Deno.test('holds a watch strap, a watch box and a watch winder', () => {
  assertEquals(held({ product_type: 'Watch Straps' })?.holdReason, 'strap');
  assertEquals(held({ product_type: 'Watch Boxes' })?.holdReason, 'accessory');
  assertEquals(held({ product_type: 'Watch Winder' })?.holdReason, 'accessory');
});

// "Signature" is not "sign", and "showcase" is not "case".
Deno.test('matches a whole word, not a prefix of one', () => {
  assertEquals(kept({ product_type: 'Signature Pieces' })?.title, 'Rolex Explorer 1016');
  assertEquals(kept({ product_type: 'Showcase' })?.title, 'Rolex Explorer 1016');
});

/* ------------------------------------------------------------- discards */

Deno.test('a discard carries the shop fields, so the operator sees why', () => {
  const skipped = refused({ product_type: 'SIGN', vendor: 'Hirsch' });

  assertEquals(skipped?.sourceUrl, 'https://shop.com/products/rolex-explorer-1016');
  assertEquals(skipped?.meta?.vendor, 'Hirsch');
  assertEquals(skipped?.meta?.productType, 'SIGN');
  assertEquals(skipped?.meta?.photoCount, 1);
});

Deno.test('a held strap keeps the shop fields and the reason', () => {
  const strap = held({
    product_type: 'Watches',
    vendor: 'Hirsch',
    title: 'Black Saffiano Watch Strap',
    tags: 'strap, leather',
  });

  assertEquals(strap?.holdReason, 'strap');
  assertEquals(strap?.meta?.vendor, 'Hirsch');
  assertEquals(strap?.meta?.productType, 'Watches');
  assertEquals(strap?.meta?.tags, ['strap', 'leather']);
});

Deno.test('a product with no photograph is refused rather than dropped', () => {
  assertEquals(refused({ images: [] })?.reason, 'no photograph');
});

/* ---------------------------------------------------------------- stock */

// Sold watches stay in the catalogue. They are what a dealer page is mostly
// made of, and retiring them is how the deck learns a watch is gone.
Deno.test('keeps a sold watch and marks it unavailable', () => {
  const item = kept({ variants: [{ available: false, price: '19950.00' }] });

  assertEquals(item?.available, false);
  assertEquals(item?.priceCents, 1_995_000);
});

Deno.test('reads stock as available when the shop states nothing', () => {
  assertEquals(kept({ variants: [{ price: '19950.00' }] })?.available, true);
});

Deno.test('refuses merch and sculpture, and keeps a type that only looks similar', () => {
  assertEquals(refused({ product_type: 'Merch' })?.reason, 'product type "Merch" is not a watch');
  assertEquals(refused({ product_type: 'Merchandise' }) !== null, true);
  assertEquals(refused({ product_type: 'Merch / Apparel' }) !== null, true);
  assertEquals(refused({ product_type: 'Sculpture' }) !== null, true);
  assertEquals(held({ product_type: 'Two Piece' })?.holdReason, 'strap');
  assertEquals(held({ product_type: 'Two-Piece' })?.holdReason, 'strap');
  assertEquals(held({ product_type: 'Nato' })?.holdReason, 'strap');
  // "Commercial" does not contain the word "merch".
  assertEquals(kept({ product_type: 'Commercial' })?.title, 'Rolex Explorer 1016');
});

Deno.test('prefixes a brand the title left out', () => {
  assertEquals(kept({ title: 'Explorer 1016', vendor: 'Rolex' })?.title, 'Rolex Explorer 1016');
});

Deno.test('does not present the shop name as the brand', () => {
  const item = kept(
    { title: '1989 Rolex Datejust 16220', vendor: "Danny's Vintage Watches" },
    "Danny's Vintage Watches"
  );
  assertEquals(item?.title, '1989 Rolex Datejust 16220');
  assertEquals(item?.meta?.vendor, "Danny's Vintage Watches");
});

Deno.test('treats Craft & Tailored as the same name as Craft + Tailored', () => {
  const item = kept({ title: '1940s Elgin A-11', vendor: 'Craft & Tailored' }, 'Craft + Tailored');
  assertEquals(item?.title, '1940s Elgin A-11');
  assertEquals(
    catalogueTitle('Craft and Tailored 1940s Elgin A-11', 'Craft & Tailored', 'Craft + Tailored'),
    '1940s Elgin A-11'
  );
});

Deno.test('strips a leading shop name and still keeps a real brand in the title', () => {
  const item = kept(
    {
      title: "Danny's Vintage Watches 1989 Rolex Datejust",
      vendor: 'Rolex',
    },
    'Danny’s Vintage Watches'
  );
  assertEquals(item?.title, '1989 Rolex Datejust');
});

Deno.test('does not prefix a placeholder vendor', () => {
  assertEquals(
    catalogueTitle('1940s Elgin A-11', 'Other', 'Craft + Tailored'),
    '1940s Elgin A-11'
  );
});

Deno.test('carries the SKU and the brand through as metadata', () => {
  const item = kept({ product_type: 'DRESS', published_at: '2024-03-11T00:00:00-04:00' });

  assertEquals(item?.meta?.sku, 'CC-1016');
  assertEquals(item?.meta?.vendor, 'Rolex');
  assertEquals(item?.meta?.productType, 'DRESS');
  assertEquals(item?.meta?.publishedAt, '2024-03-11T00:00:00-04:00');
});

/* --------------------------------------------------------------- paging */

function watch(id: number, fields: Record<string, unknown> = {}) {
  return product({ id, handle: `watch-${id}`, title: `Explorer ${id}`, ...fields });
}

/**
 * One fake shop. `pages` is keyed by the page parameter, and a missing page
 * is an empty feed, which is how Shopify ends a catalogue.
 */
function shop(pages: Json[][], options: { robots?: string; metaFails?: number } = {}) {
  const calls: string[] = [];
  const pauses: number[] = [];
  let metaFails = options.metaFails ?? 0;

  const fetchText = async (url: URL, _accept: string): Promise<TextResponse> => {
    calls.push(`${url.pathname}${url.search}`);
    if (url.pathname === '/robots.txt') {
      return { status: 200, body: options.robots ?? 'User-agent: *\nAllow: /\n' };
    }
    if (url.pathname === '/meta.json') {
      if (metaFails > 0) {
        metaFails -= 1;
        return { status: 503, body: '' };
      }
      return {
        status: 200,
        body: JSON.stringify({ currency: 'USD', name: "Danny's Vintage Watches" }),
      };
    }
    const page = Number(url.searchParams.get('page') ?? '1');
    const batch = pages[page - 1] ?? [];
    return { status: 200, body: JSON.stringify({ products: batch }) };
  };

  return {
    calls,
    pauses,
    read: (limit = 100, pageSize?: number, extra: { startPage?: number; maxPages?: number } = {}) =>
      fetchShopifyItems('https://shop.example', limit, 0, {
        fetchText,
        pause: async (ms) => {
          pauses.push(ms);
        },
        pageSize,
        ...extra,
      }),
  };
}

Deno.test('a page budget stops on a full page and names the next one', async () => {
  const fixture = shop([[watch(1), watch(2)], [watch(3)]]);
  const read = await fixture.read(100, 2, { maxPages: 1 });
  assertEquals(read?.complete, false);
  assertEquals(read?.nextPage, 2);
  assertEquals(read?.items.map((item) => item.externalId), ['shopify:1', 'shopify:2']);
});

Deno.test('the following page completes a short feed', async () => {
  const fixture = shop([[watch(1), watch(2)], [watch(3)]]);
  const read = await fixture.read(100, 2, { startPage: 2, maxPages: 1 });
  assertEquals(read?.complete, true);
  assertEquals(read?.nextPage, undefined);
  assertEquals(read?.items.map((item) => item.externalId), ['shopify:3']);
});

Deno.test('a short read is incomplete when the adapter stopped early', () => {
  // The old check was `items.length < limit`. A page cap with room left in
  // the cap then looked like the end, and absence retired watches never read.
  assertEquals(catalogueComplete({ items: [1], complete: false }, 100), false);
  assertEquals(catalogueComplete({ items: [1], complete: true }, 100), true);
  assertEquals(catalogueComplete({ items: [1, 2] }, 2), false);
  assertEquals(catalogueComplete({ items: [1] }, 2), true);
});

Deno.test('walks past the old ten-page ceiling until the feed ends', async () => {
  const pages = Array.from({ length: 11 }, (_, index) => [watch(index + 1)]);
  const fixture = shop(pages);
  const read = await fixture.read(100, 1);

  assertEquals(read?.complete, true);
  assertEquals(read?.items.length, 11);
  assertEquals(read?.items[10]?.externalId, 'shopify:11');
  assertEquals(fixture.calls.some((call) => call.includes('page=11')), true);
  assertEquals(fixture.calls.filter((call) => call.includes('page=12')).length, 1);
  assertEquals(fixture.pauses.every((ms) => ms === SHOPIFY_PAUSE_MS), true);
  assertEquals(fixture.calls[0], '/robots.txt');
});

Deno.test('asks Shopify for 250 products a page and stops on a short page', async () => {
  const fixture = shop([[watch(1)]]);
  const read = await fixture.read();

  assertEquals(read?.complete, true);
  assertEquals(read?.items.length, 1);
  assertEquals(fixture.calls.some((call) => call.includes('limit=250')), true);
  assertEquals(fixture.calls.some((call) => call.includes('page=2')), false);
});

Deno.test('the page ceiling is incomplete even when the item cap had room', async () => {
  const pages = Array.from({ length: MAX_PAGES + 5 }, (_, index) => [watch(index + 1)]);
  const fixture = shop(pages);
  const read = await fixture.read(10_000, 1);

  assertEquals(read?.complete, false);
  assertEquals(read?.items.length, MAX_PAGES);
  assertEquals(fixture.calls.some((call) => call.includes(`page=${MAX_PAGES}`)), true);
  assertEquals(fixture.calls.some((call) => call.includes(`page=${MAX_PAGES + 1}`)), false);
});

Deno.test('hitting the kept-watch limit does not claim the feed ended', async () => {
  const fixture = shop([
    [watch(1), watch(2)],
    [watch(3), watch(4)],
  ]);
  const read = await fixture.read(3, 2);

  assertEquals(read?.complete, false);
  assertEquals(read?.items.length, 3);
  assertEquals(fixture.calls.some((call) => call.includes('page=3')), false);
});

Deno.test('a repeated page is not the end of the shop', async () => {
  const same = [watch(1), watch(2)];
  const fixture = shop([same, same]);
  const read = await fixture.read(100, 2);

  assertEquals(read?.complete, false);
  assertEquals(read?.items.map((item) => item.externalId), ['shopify:1', 'shopify:2']);
  assertEquals(fixture.calls.some((call) => call.includes('page=3')), false);
});

Deno.test('a page that fails after one retry leaves the read incomplete', async () => {
  const calls: string[] = [];
  const fetchText = async (url: URL): Promise<TextResponse> => {
    calls.push(`${url.pathname}${url.search}`);
    if (url.pathname === '/robots.txt') return { status: 200, body: 'User-agent: *\nAllow: /\n' };
    if (url.pathname === '/meta.json') {
      return { status: 200, body: JSON.stringify({ currency: 'USD', name: 'Shop' }) };
    }
    const page = Number(url.searchParams.get('page') ?? '1');
    if (page === 1) return { status: 200, body: JSON.stringify({ products: [watch(1), watch(2)] }) };
    return { status: 503, body: '' };
  };

  const read = await fetchShopifyItems('https://shop.example', 100, 0, {
    fetchText,
    pause: async () => {},
    pageSize: 2,
  });

  assertEquals(read?.complete, false);
  assertEquals(read?.items.length, 2);
  assertEquals(calls.filter((call) => call.includes('page=2')).length, 2);
});

Deno.test('a feed that never answers is a refusal, not another adapter', async () => {
  const fetchText = async (url: URL): Promise<TextResponse> => {
    if (url.pathname === '/robots.txt') return { status: 200, body: 'User-agent: *\nAllow: /\n' };
    return { status: 503, body: '' };
  };

  await assertRejects(
    () => fetchShopifyItems('https://shop.example', 100, 0, { fetchText, pause: async () => {} }),
    CatalogueRefused
  );
});

Deno.test('a 404 product feed is not Shopify', async () => {
  const fetchText = async (url: URL): Promise<TextResponse | null> => {
    if (url.pathname === '/robots.txt') return { status: 200, body: 'User-agent: *\nAllow: /\n' };
    return { status: 404, body: '' };
  };

  assertEquals(
    await fetchShopifyItems('https://shop.example', 100, 0, { fetchText, pause: async () => {} }),
    null
  );
});

Deno.test('robots.txt is read before the feed, and a disallow is not fetched', async () => {
  const calls: string[] = [];
  const fetchText = async (url: URL): Promise<TextResponse> => {
    calls.push(url.pathname);
    return { status: 200, body: 'User-agent: *\nDisallow: /products.json\n' };
  };

  await assertRejects(
    () => fetchShopifyItems('https://shop.example', 100, 0, { fetchText, pause: async () => {} }),
    CatalogueRefused
  );
  assertEquals(calls, ['/robots.txt']);
});

Deno.test('a crawl-delay that does not fit the read is a refusal, and one that fits is waited', async () => {
  const refused = async (url: URL): Promise<TextResponse> => {
    if (url.pathname !== '/robots.txt') throw new Error(`fetched ${url.pathname}`);
    return { status: 200, body: 'User-agent: *\nCrawl-delay: 30\nAllow: /\n' };
  };

  await assertRejects(
    () =>
      fetchShopifyItems('https://shop.example', 100, 0, {
        fetchText: refused,
        pause: async () => {},
        budgetMs: 5_000,
      }),
    CatalogueRefused,
  );

  const fixture = shop([[watch(1, { vendor: 'Omega', title: 'Explorer 1' })]], {
    robots: 'User-agent: *\nCrawl-delay: 10\nAllow: /\n',
  });
  const read = await fixture.read(10, 250);
  assertEquals(read?.items[0]?.title.includes('Explorer 1'), true);
  assertEquals(fixture.pauses.every((ms) => ms === 10_000), true);
  assertEquals(fixture.pauses.length > 0, true);

  const tightCalls: string[] = [];
  const tight = await fetchShopifyItems('https://shop.example', 10, 0, {
    fetchText: async (url) => {
      tightCalls.push(url.pathname);
      return { status: 200, body: 'User-agent: *\nCrawl-delay: 10\nAllow: /\n' };
    },
    pause: async () => {},
    budgetMs: 5_000,
  });
  assertEquals(tight?.complete, false);
  assertEquals(tight?.nextPage, 1);
  assertEquals(tightCalls, ['/robots.txt']);
});

Deno.test('a USD product feed is stored as USD when meta.json says JPY', async () => {
  const calls: string[] = [];
  const fetchText = async (url: URL): Promise<TextResponse> => {
    calls.push(`${url.pathname}${url.search}`);
    if (url.pathname === '/robots.txt') return { status: 200, body: 'User-agent: *\nAllow: /\n' };
    if (url.pathname === '/meta.json') {
      return {
        status: 200,
        body: JSON.stringify({ currency: 'JPY', country: 'JP', name: 'Shop' }),
      };
    }
    if (url.pathname === '/cart.js') {
      return { status: 200, body: JSON.stringify({ currency: 'USD' }) };
    }
    return {
      status: 200,
      body: JSON.stringify({
        products: [product({ variants: [{ available: true, price: '3765.00', sku: '1' }] })],
      }),
    };
  };

  const read = await fetchShopifyItems('https://shop.example', 10, 0, {
    fetchText,
    pause: async () => {},
    pageSize: 1,
  });

  assertEquals(read?.items[0]?.currency, 'USD');
  assertEquals(read?.items[0]?.priceCents, 376_500);
  assertEquals(calls.some((call) => call.includes('/products.json') && call.includes('country=JP')), true);
});

Deno.test('a blocked cart stores the shop-currency amount, not a geo-converted one', async () => {
  const calls: string[] = [];
  const fetchText = async (url: URL): Promise<TextResponse> => {
    calls.push(`${url.pathname}${url.search}`);
    if (url.pathname === '/cart.js') throw new Error(`fetched ${url.pathname}${url.search}`);
    if (url.pathname === '/robots.txt') {
      return { status: 200, body: 'User-agent: *\nAllow: /\nDisallow: /cart.js\n' };
    }
    if (url.pathname === '/meta.json') {
      return {
        status: 200,
        body: JSON.stringify({ currency: 'EUR', country: 'PL', name: 'Dumarko' }),
      };
    }
    const price =
      url.searchParams.get('country') === 'PL'
        ? '13509.00'
        : url.searchParams.get('currency') === 'EUR'
          ? '2990.00'
          : '3268.00';
    return {
      status: 200,
      body: JSON.stringify({
        products: [
          product({
            title: 'Omega Seamaster 2577',
            vendor: 'Omega',
            variants: [{ available: true, price, sku: '1' }],
          }),
        ],
      }),
    };
  };

  const read = await fetchShopifyItems('https://dumarko.example', 10, 0, {
    fetchText,
    pause: async () => {},
    pageSize: 1,
  });

  assertEquals(read?.items[0]?.currency, 'EUR');
  assertEquals(read?.items[0]?.priceCents, 299_000);
  assertEquals(calls.some((call) => call.startsWith('/cart.js')), false);
  assertEquals(calls.some((call) => call.includes('country=PL')), false);
});

Deno.test('a blocked cart keeps matching amounts on a later products.json page', async () => {
  const fetchText = async (url: URL): Promise<TextResponse> => {
    if (url.pathname === '/cart.js') throw new Error(`fetched ${url.pathname}${url.search}`);
    if (url.pathname === '/robots.txt') {
      return { status: 200, body: 'User-agent: *\nAllow: /\nDisallow: /cart.js\n' };
    }
    if (url.pathname === '/meta.json') {
      return {
        status: 200,
        body: JSON.stringify({ currency: 'EUR', country: 'PL', name: 'EVW' }),
      };
    }
    const page = Number(url.searchParams.get('page') ?? '1');
    if (page > 2) return { status: 200, body: JSON.stringify({ products: [] }) };
    const euro = url.searchParams.get('currency') === 'EUR';
    const price = euro ? (page === 1 ? '990.00' : '1090.00') : page === 1 ? '1082.00' : '1192.00';
    return {
      status: 200,
      body: JSON.stringify({
        products: [
          product({
            id: page,
            handle: `watch-${page}`,
            title: `Omega ${page}`,
            vendor: 'Omega',
            variants: [{ available: true, price, sku: String(page) }],
          }),
        ],
      }),
    };
  };

  const read = await fetchShopifyItems('https://evw.example', 10, 0, {
    fetchText,
    pause: async () => {},
    pageSize: 1,
  });

  assertEquals(read?.items.map((item) => [item.currency, item.priceCents]), [
    ['EUR', 99_000],
    ['EUR', 109_000],
  ]);
});

for (const shop of [
  { currency: 'EUR', country: 'DE', price: '1900.00', cents: 190_000 },
  { currency: 'USD', country: 'US', price: '17850.00', cents: 1_785_000 },
  { currency: 'GBP', country: 'GB', price: '2450.00', cents: 245_000 },
  { currency: 'JPY', country: 'JP', price: '376500.00', cents: 37_650_000 },
] as const) {
  Deno.test(`a ${shop.currency} Shopify shop stores that currency and amount`, async () => {
    const fetchText = async (url: URL): Promise<TextResponse> => {
      if (url.pathname === '/robots.txt') return { status: 200, body: 'User-agent: *\nAllow: /\n' };
      if (url.pathname === '/meta.json') {
        return {
          status: 200,
          body: JSON.stringify({ currency: shop.currency, country: shop.country, name: 'Shop' }),
        };
      }
      if (url.pathname === '/cart.js') {
        return { status: 200, body: JSON.stringify({ currency: shop.currency }) };
      }
      return {
        status: 200,
        body: JSON.stringify({
          products: [product({ variants: [{ available: true, price: shop.price, sku: '1' }] })],
        }),
      };
    };

    const read = await fetchShopifyItems('https://shop.example', 10, 0, {
      fetchText,
      pause: async () => {},
      pageSize: 1,
    });

    assertEquals(read?.items[0]?.currency, shop.currency);
    assertEquals(read?.items[0]?.priceCents, shop.cents);
  });
}

Deno.test('a confirmed home-market currency stores that market amount', async () => {
  const fetchText = async (url: URL): Promise<TextResponse> => {
    if (url.pathname === '/robots.txt') return { status: 200, body: 'User-agent: *\nAllow: /\n' };
    if (url.pathname === '/meta.json') {
      return { status: 200, body: JSON.stringify({ currency: 'EUR', country: 'PL', name: 'Shop' }) };
    }
    if (url.pathname === '/cart.js') {
      const code = url.searchParams.get('country') === 'PL' ? 'PLN' : 'EUR';
      return { status: 200, body: JSON.stringify({ currency: code }) };
    }
    const price = url.searchParams.get('country') === 'PL' ? '10060.00' : '2230.00';
    return {
      status: 200,
      body: JSON.stringify({
        products: [product({ variants: [{ available: true, price, sku: '1' }] })],
      }),
    };
  };

  const read = await fetchShopifyItems('https://shop.example', 10, 0, {
    fetchText,
    pause: async () => {},
    pageSize: 1,
  });

  assertEquals(read?.items[0]?.currency, 'PLN');
  assertEquals(read?.items[0]?.priceCents, 1_006_000);
});

Deno.test('a crawl-delay raises the pause, and one meta failure is retried', async () => {
  const fixture = shop([[watch(1, { vendor: "Danny's Vintage Watches", title: '1989 Rolex Datejust' })]], {
    robots: 'User-agent: *\nAllow: /\nCrawl-delay: 2\n',
    metaFails: 1,
  });
  const read = await fixture.read(10, 250);

  assertEquals(read?.complete, true);
  assertEquals(read?.items[0]?.title, '1989 Rolex Datejust');
  assertEquals(read?.items[0]?.currency, 'USD');
  assertEquals(fixture.pauses.every((ms) => ms === 2_000), true);
  assertEquals(fixture.calls.filter((call) => call === '/meta.json').length, 2);
});

Deno.test('Connoisseur pocket watches are held, including a generic WATCH type', () => {
  const titles = [
    '1865 Waltham P.S. Bartlett Civil War Era 18 Size Pocket Watch Same Brand Given to Abraham Lincoln at Gettysburg',
    '1914 Vacheron Constantin for Merimont Mens Art Deco 44mm Pocket Watch Platinum',
    "Owned/Used by ZZ Top's Dusty Hill Harley-Davidson Chrome Pocket Watch",
  ];
  for (const title of titles) {
    const item = held({
      title,
      handle: 'pocket-watch',
      product_type: 'WATCH',
      tags: 'Mens, Pocket Watch, Vintage',
    });
    assertEquals(item?.holdReason, 'not_a_watch', title);
  }
});

Deno.test('merch is skipped and does not hide the watch after it', async () => {
  const fixture = shop(
    [[watch(1, { product_type: 'Merch', title: 'Cap' }), watch(2, { title: 'Submariner', vendor: 'Rolex' })]],
    {}
  );
  const read = await fixture.read(10, 2);

  assertEquals(read?.complete, true);
  assertEquals(read?.items.map((item) => item.title), ['Rolex Submariner']);
  assertEquals(read?.skipped[0]?.reason, 'product type "Merch" is not a watch');
});

Deno.test('the catalogue reader names itself GrahamBot', async () => {
  const original = globalThis.fetch;
  let seen = '';
  globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) => {
    seen = new Headers(init?.headers).get('User-Agent') ?? '';
    return Promise.resolve(new Response('{}', { status: 200 }));
  }) as typeof fetch;

  try {
    await fetchText(new URL('https://shop.example/robots.txt'), 'text/plain');
    assertEquals(seen, USER_AGENT);
  } finally {
    globalThis.fetch = original;
  }
});

Deno.test('Shopify short-circuits known sold and held unavailable products', async () => {
  const products = [
    watch(1, { variants: [{ available: false, price: '1000.00' }] }),
    watch(2, { variants: [{ available: false, price: '1000.00' }] }),
    watch(3, { variants: [{ available: true, price: '1000.00' }] }),
  ];
  const fetchTextStub = async (url: URL): Promise<TextResponse> => {
    if (url.pathname === '/robots.txt') return { status: 200, body: 'User-agent: *\nAllow: /\n' };
    if (url.pathname === '/meta.json') return { status: 200, body: JSON.stringify({ currency: 'USD', name: 'Bench' }) };
    return { status: 200, body: JSON.stringify({ products }) };
  };
  const read = await fetchShopifyItems('https://shop.example', 100, 0, {
    fetchText: fetchTextStub,
    pause: async () => {},
    known: {
      liveExternalIds: new Set(['shopify:2']),
      liveUrlKeys: new Set(),
      heldExternalIds: new Set(),
      heldUrlKeys: new Set(),
      soldExternalIds: new Set(['shopify:1']),
      soldUrlKeys: new Set(),
    },
  });
  assertEquals(read?.complete, true);
  assertEquals(read?.unchangedExternalIds, ['shopify:1']);
  assertEquals(read?.items.map((item) => item.externalId), ['shopify:2', 'shopify:3']);
});

Deno.test('Shopify backs off on 429 during products.json and completes the read', async () => {
  let feedCalls = 0;
  const pauses: number[] = [];
  const cooldowns: number[] = [];
  const gate = {
    run: <T>(task: () => Promise<T>) => task(),
    cooldown: (ms: number) => cooldowns.push(ms),
  };
  const fetchTextStub = async (url: URL): Promise<TextResponse> => {
    if (url.pathname === '/robots.txt') return { status: 200, body: 'User-agent: *\nAllow: /\n' };
    if (url.pathname === '/meta.json') return { status: 200, body: JSON.stringify({ currency: 'USD', name: 'Bench' }) };
    if (url.pathname === '/cart.js') return { status: 200, body: JSON.stringify({ currency: 'USD' }) };
    feedCalls += 1;
    if (feedCalls <= 2) return { status: 429, body: '', retryAfterMs: feedCalls === 1 ? 8_000 : null };
    return { status: 200, body: JSON.stringify({ products: [watch(1)] }) };
  };
  const read = await fetchShopifyItems('https://shop.example', 100, 0, {
    fetchText: fetchTextStub,
    pause: async (ms) => {
      pauses.push(ms);
    },
    gate,
  });
  assertEquals(read?.complete, true);
  assertEquals(read?.items.length, 1);
  assertEquals(feedCalls, 3);
  assertEquals(cooldowns, [8_000, 15_000]);
  assertEquals(pauses.slice(-2), [8_000, 15_000]);
});

Deno.test('a scheduled slice with a six-page budget reads one products.json page', async () => {
  const calls: string[] = [];
  const pages = Array.from({ length: 7 }, (_, index) => [watch(index * 2 + 1), watch(index * 2 + 2)]);
  const fetchTextStub = async (url: URL): Promise<TextResponse> => {
    calls.push(url.pathname);
    if (url.pathname === '/robots.txt') return { status: 200, body: 'User-agent: *\nAllow: /\n' };
    if (url.pathname === '/meta.json') return { status: 200, body: JSON.stringify({ currency: 'USD', name: 'Bench' }) };
    const page = Number(url.searchParams.get('page') ?? '1');
    return { status: 200, body: JSON.stringify({ products: pages[page - 1] ?? [] }) };
  };
  const read = await adapterItems('https://shop.example', 100, 0, {
    scheduled: true,
    maxPages: 6,
    pageSize: 2,
    fetchText: fetchTextStub,
    pause: async () => {},
  });
  assertEquals(calls.filter((path) => path === '/products.json').length, 1);
  assertEquals(read?.nextPage, 2);
  assertEquals(read?.complete, false);
  assertEquals(read?.items.map((item) => item.externalId), ['shopify:1', 'shopify:2']);
});

Deno.test('a direct scheduled slice walks every products.json page in one pass', async () => {
  const calls: string[] = [];
  const pages = Array.from({ length: 3 }, (_, index) => [watch(index * 2 + 1), watch(index * 2 + 2)]);
  const fetchTextStub = async (url: URL): Promise<TextResponse> => {
    calls.push(url.pathname);
    if (url.pathname === '/robots.txt') return { status: 200, body: 'User-agent: *\nAllow: /\n' };
    if (url.pathname === '/meta.json') return { status: 200, body: JSON.stringify({ currency: 'USD', name: 'Bench' }) };
    if (url.pathname === '/cart.js') return { status: 200, body: JSON.stringify({ currency: 'USD' }) };
    const page = Number(url.searchParams.get('page') ?? '1');
    return { status: 200, body: JSON.stringify({ products: pages[page - 1] ?? [] }) };
  };
  const read = await adapterItems('https://shop.example', 100, 0, {
    scheduled: true,
    direct: true,
    pageSize: 2,
    fetchText: fetchTextStub,
    pause: async () => {},
  });
  assertEquals(calls.filter((path) => path === '/robots.txt').length, 1);
  assertEquals(calls.filter((path) => path === '/meta.json').length, 1);
  assertEquals(calls.filter((path) => path === '/cart.js').length, 1);
  assertEquals(calls.filter((path) => path === '/products.json').length, 4);
  assertEquals(read?.complete, true);
  assertEquals(read?.nextPage, undefined);
  assertEquals(read?.items.length, 6);
});

Deno.test('a direct scheduled slice pins shop currency when cart.js is blocked', async () => {
  const calls: string[] = [];
  const fetchTextStub = async (url: URL): Promise<TextResponse> => {
    calls.push(`${url.pathname}${url.search}`);
    if (url.pathname === '/cart.js') throw new Error(`fetched ${url.pathname}${url.search}`);
    if (url.pathname === '/robots.txt') {
      return { status: 200, body: 'User-agent: *\nAllow: /\nDisallow: /cart.js\n' };
    }
    if (url.pathname === '/meta.json') {
      return {
        status: 200,
        body: JSON.stringify({ currency: 'EUR', country: 'PL', name: 'EVW' }),
      };
    }
    const page = Number(url.searchParams.get('page') ?? '1');
    if (page > 2) return { status: 200, body: JSON.stringify({ products: [] }) };
    const euro = url.searchParams.get('currency') === 'EUR';
    const price = euro ? (page === 1 ? '990.00' : '1090.00') : page === 1 ? '1082.00' : '1192.00';
    return {
      status: 200,
      body: JSON.stringify({
        products: [
          product({
            id: page,
            handle: `watch-${page}`,
            title: `Omega ${page}`,
            vendor: 'Omega',
            variants: [{ available: true, price, sku: String(page) }],
          }),
        ],
      }),
    };
  };
  const read = await adapterItems('https://evw.example', 100, 0, {
    scheduled: true,
    direct: true,
    pageSize: 1,
    fetchText: fetchTextStub,
    pause: async () => {},
  });
  assertEquals(read?.items.map((item) => [item.currency, item.priceCents]), [
    ['EUR', 99_000],
    ['EUR', 109_000],
  ]);
  assertEquals(calls.filter((call) => call.startsWith('/robots.txt')).length, 1);
  assertEquals(calls.filter((call) => call.startsWith('/meta.json')).length, 1);
  assertEquals(calls.some((call) => call.startsWith('/cart.js')), false);
  assertEquals(calls.some((call) => call.includes('country=PL')), false);
  assertEquals(calls.filter((call) => call.includes('/products.json') && call.includes('currency=EUR')).length, 3);
});

Deno.test('preferredProvider tries the known shop adapter before probing Shopify', async () => {
  const calls: string[] = [];
  const fetchTextStub = async (url: URL): Promise<TextResponse> => {
    calls.push(url.pathname);
    if (url.pathname === '/robots.txt') return { status: 200, body: 'User-agent: *\nAllow: /\n' };
    if (url.pathname === '/wp-json/wc/store/v1/products') {
      return {
        status: 200,
        body: JSON.stringify([
          {
            id: 42,
            name: '1968 Omega Speedmaster',
            permalink: 'https://woo.example/product/omega-speedmaster/',
            is_in_stock: true,
            prices: { price: '450000', currency_code: 'USD', currency_minor_unit: 2 },
            images: [{ src: 'https://woo.example/1.jpg' }],
            categories: [{ name: 'Watches' }],
          },
        ]),
      };
    }
    return { status: 404, body: '' };
  };
  const read = await adapterItems('https://woo.example', 100, 0, {
    preferredProvider: 'woocommerce',
    fetchText: fetchTextStub,
    pause: async () => {},
  });
  assertEquals(read?.provider, 'woocommerce');
  assertEquals(read?.items.length, 1);
  assertEquals(calls.includes('/meta.json'), false);
  assertEquals(calls.includes('/products.json'), false);
});
