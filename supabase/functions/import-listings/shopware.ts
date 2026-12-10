import { classifyCatalogueItem } from './nonwatch.ts';
import { assertCrawlDelay, CatalogueRefused, createPacer, policyFromRobotsResponse } from './robots.ts';
import {
  fetchText,
  productKey,
  type AdapterRead,
  type ItemMeta,
  type KnownCatalog,
  type SourceItem,
  type TextResponse,
} from './source.ts';

const HOST = 'antique-watches.de';
const PAUSE_MS = 1_000;
const CATEGORIES = ['/Herrenuhren/', '/Damenuhren/'] as const;

export type ShopwareCard = {
  url: string;
  title: string;
  productId: string | null;
};

export type ShopwareProduct = {
  title: string;
  stockNumber: string;
  brand: string | null;
  priceCents: number | null;
  currency: string | null;
  text: string;
  photoUrls: string[];
  forSale: boolean;
};

export type ShopwareIO = {
  fetchText?: (url: URL, accept: string) => Promise<TextResponse | null>;
  pause?: (ms: number) => Promise<void>;
  startPage?: number;
  maxPages?: number;
  budgetMs?: number;
  known?: KnownCatalog;
};

type Mapped =
  | SourceItem
  | { skip: true; reason: string; title: string };

function decodeHtml(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, digits) => String.fromCodePoint(Number(digits)));
}

function metaContent(html: string, property: string): string | null {
  const escaped = property.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(
    `<meta\\b[^>]*property=["']${escaped}["'][^>]*content=["']([^"']*)["']|<meta\\b[^>]*content=["']([^"']*)["'][^>]*property=["']${escaped}["']`,
    'i',
  );
  const match = html.match(pattern);
  const raw = match?.[1] ?? match?.[2];
  if (!raw) return null;
  const value = decodeHtml(raw).trim();
  return value || null;
}

function productUrl(raw: string, pageUrl: string): string | null {
  try {
    const url = new URL(raw, pageUrl);
    url.hash = '';
    url.search = '';
    const path = url.pathname.replace(/\/+$/, '');
    if (!/\/\d+$/.test(path)) return null;
    if (/\/(?:ersatzteile|ratgeber)(?:\/|$)/i.test(path)) return null;
    return url.toString();
  } catch {
    return null;
  }
}

export function parseShopwareListing(html: string, pageUrl: string): { cards: ShopwareCard[]; lastPage: number } {
  const cards: ShopwareCard[] = [];
  const seen = new Set<string>();
  const marks = [...html.matchAll(/data-product-information="([^"]*)"/g)];
  for (let index = 0; index < marks.length; index += 1) {
    const mark = marks[index];
    const start = mark.index ?? 0;
    const end = marks[index + 1]?.index ?? start + 12_000;
    const window = html.slice(start, end);
    let info: { id?: unknown; name?: unknown } = {};
    try {
      info = JSON.parse(decodeHtml(mark[1]));
    } catch {
      info = {};
    }
    const link = window.match(/href="([^"]+)"[^>]*title="([^"]*)"/i);
    const href = link?.[1] ?? window.match(/href="([^"]+)"/i)?.[1];
    if (!href) continue;
    const url = productUrl(href, pageUrl);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const titled = link?.[2] ? decodeHtml(link[2]).trim() : '';
    const named = typeof info.name === 'string' ? info.name.trim() : '';
    cards.push({
      url,
      title: titled || named,
      productId: typeof info.id === 'string' ? info.id : null,
    });
  }
  const pages = [...html.matchAll(/data-page="(\d+)"/g)].map((match) => Number(match[1]));
  const lastPage = pages.length > 0 ? Math.max(...pages) : 1;
  return { cards, lastPage };
}

function photoUrls(html: string): string[] {
  const urls: string[] = [];
  const seen = new Set<string>();
  for (const tag of html.matchAll(/<img\b[^>]*>/gi)) {
    const img = tag[0];
    if (!/gallery-slider-image/.test(img)) continue;
    const full = img.match(/data-full-image="([^"]+)"/i);
    if (!full) continue;
    const raw = decodeHtml(full[1]);
    if (raw.includes('/thumbnail/')) continue;
    const key = raw.split('?')[0];
    if (!key.startsWith('http') || seen.has(key)) continue;
    seen.add(key);
    urls.push(key);
  }
  return urls;
}

export function parseShopwareProduct(html: string, pageUrl: string): ShopwareProduct | null {
  const ogTitle = metaContent(html, 'og:title');
  const amount = metaContent(html, 'product:price:amount');
  if (!ogTitle && !amount) return null;
  const fromUrl = pageUrl.match(/\/(\d+)\/?$/)?.[1] ?? null;
  const fromTitle = ogTitle?.match(/\|\s*(\d+)\s*$/)?.[1] ?? null;
  const stockNumber = fromUrl ?? fromTitle;
  if (!stockNumber) return null;
  const price = amount == null ? Number.NaN : Number(amount);
  const currency = metaContent(html, 'product:price:currency');
  return {
    title: (ogTitle ?? '').replace(/\s*\|\s*\d+\s*$/, '').trim(),
    stockNumber,
    brand: metaContent(html, 'product:brand'),
    priceCents: Number.isFinite(price) && price > 0 ? Math.round(price * 100) : null,
    currency: currency ? currency.toUpperCase() : null,
    text: metaContent(html, 'og:description') ?? '',
    photoUrls: photoUrls(html),
    forSale: /btn-buy/.test(html),
  };
}

function mapProduct(product: ShopwareProduct, pageUrl: string, minPhotos: number): Mapped {
  const decision = classifyCatalogueItem({
    title: product.title,
    text: product.text,
    productType: null,
    tags: [],
    vendor: product.brand,
    sourceUrl: pageUrl,
  });
  if (!product.title) return { skip: true, reason: 'no title', title: '' };
  if (!product.photoUrls.length && decision.decision !== 'hold') {
    return { skip: true, reason: 'no photograph', title: product.title };
  }
  if (decision.decision !== 'hold' && product.photoUrls.length < minPhotos) {
    return {
      skip: true,
      reason: `${product.photoUrls.length} photograph(s), under the ${minPhotos} a catalogue row needs`,
      title: product.title,
    };
  }
  const meta: ItemMeta = {
    vendor: product.brand,
    productType: null,
    sku: product.stockNumber,
    photoCount: product.photoUrls.length,
    publishedAt: null,
    updatedAt: null,
  };
  return {
    externalId: `shopware:${product.stockNumber}`,
    title: product.title,
    text: product.text,
    sourceUrl: pageUrl,
    photoUrls: product.photoUrls,
    priceCents: product.priceCents,
    currency: product.currency,
    available: product.forSale,
    meta,
    ...(decision.decision === 'hold' ? { holdReason: decision.reason } : {}),
  };
}

async function loadPolicy(
  origin: string,
  fetchBody: (url: URL, accept: string) => Promise<TextResponse | null>,
  pause: (ms: number) => Promise<void>,
) {
  const url = new URL('/robots.txt', origin);
  let response = await fetchBody(url, 'text/plain');
  if (!response || response.status === 429 || response.status >= 500) {
    await pause(PAUSE_MS);
    response = await fetchBody(url, 'text/plain');
  }
  if (!response) {
    throw new CatalogueRefused('Could not read robots.txt, so this catalogue was not read.');
  }
  return policyFromRobotsResponse(response.status, response.body);
}

function hostOf(sourceUrl: string): string | null {
  try {
    return new URL(sourceUrl).hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
}

export async function fetchShopwareItems(
  sourceUrl: string,
  limit: number,
  minPhotos = 0,
  io: ShopwareIO = {},
): Promise<AdapterRead | null> {
  if (hostOf(sourceUrl) !== HOST) return null;
  const origin = new URL(sourceUrl).origin;
  const fetchBody = io.fetchText ?? fetchText;
  const pause = io.pause ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  const policy = await loadPolicy(origin, fetchBody, pause);
  assertCrawlDelay(policy.crawlDelayMs);
  const take = createPacer({
    crawlDelayMs: policy.crawlDelayMs,
    floorMs: PAUSE_MS,
    budgetMs: io.budgetMs,
    pause,
  });
  const start = Math.max(1, Math.floor(io.startPage ?? 1));
  const readAll = io.maxPages == null || io.maxPages === 1;
  const cap = readAll ? limit : Math.max(1, Math.floor(io.maxPages ?? limit));

  const unchangedUrlKeys: string[] = [];
  const unfinished = (nextPage: number, items: SourceItem[] = [], skipped: AdapterRead['skipped'] = []): AdapterRead => ({
    items,
    skipped,
    unchangedUrlKeys,
    recognized: true,
    complete: false,
    nextPage,
  });

  const urls: string[] = [];
  const seen = new Set<string>();
  for (const path of CATEGORIES) {
    const first = new URL(path, origin);
    if (!policy.allows(first)) {
      throw new CatalogueRefused(
        `robots.txt does not allow ${first.pathname}, so this catalogue was not read.`,
      );
    }
    if (!(await take())) return unfinished(start);
    const firstPage = await fetchBody(first, 'text/html');
    if (!firstPage || firstPage.status < 200 || firstPage.status >= 300) return unfinished(start);
    const parsed = parseShopwareListing(firstPage.body, first.toString());
    for (const card of parsed.cards) {
      if (seen.has(card.url)) continue;
      seen.add(card.url);
      urls.push(card.url);
    }
    for (let page = 2; page <= parsed.lastPage; page += 1) {
      const next = new URL(path, origin);
      next.search = `?p=${page}`;
      if (!policy.allows(next)) {
        throw new CatalogueRefused(
          `robots.txt does not allow ${next.pathname}${next.search}, so this catalogue was not read.`,
        );
      }
      if (!(await take())) return unfinished(start);
      const response = await fetchBody(next, 'text/html');
      if (!response || response.status < 200 || response.status >= 300) return unfinished(start);
      const more = parseShopwareListing(response.body, next.toString());
      for (const card of more.cards) {
        if (seen.has(card.url)) continue;
        seen.add(card.url);
        urls.push(card.url);
      }
    }
  }

  const items: SourceItem[] = [];
  const skipped: AdapterRead['skipped'] = [];
  const slice = urls.slice(start - 1);
  const known = io.known;
  let opened = 0;
  for (let index = 0; index < slice.length; index += 1) {
    const nextPage = start + index;
    if (items.length >= limit || (!readAll && opened >= cap)) {
      return unfinished(nextPage, items, skipped);
    }
    const page = new URL(slice[index]);
    if (page.origin !== origin) continue;
    const key = productKey(page.toString());
    if (known && (known.soldUrlKeys.has(key) || known.heldUrlKeys.has(key))) {
      unchangedUrlKeys.push(key);
      continue;
    }
    if (!policy.allows(page)) {
      throw new CatalogueRefused(
        `robots.txt does not allow ${page.pathname}, so this catalogue was not read.`,
      );
    }
    if (!(await take())) return unfinished(nextPage, items, skipped);
    const response = await fetchBody(page, 'text/html');
    if (!response || response.status < 200 || response.status >= 300) {
      return unfinished(nextPage, items, skipped);
    }
    opened += 1;
    const product = parseShopwareProduct(response.body, page.toString());
    if (!product) return unfinished(nextPage, items, skipped);
    const mapped = mapProduct(product, page.toString(), minPhotos);
    if ('skip' in mapped) {
      skipped.push({
        sourceUrl: page.toString(),
        title: mapped.title || page.toString(),
        reason: mapped.reason,
        meta: null,
      });
      continue;
    }
    items.push(mapped);
  }

  return { items, skipped, unchangedUrlKeys, recognized: true, complete: true };
}
