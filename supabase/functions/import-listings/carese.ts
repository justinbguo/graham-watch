import { classifyCatalogueItem } from './nonwatch.ts';
import { assertCrawlDelay, CatalogueRefused, createPacer, policyFromRobotsResponse } from './robots.ts';
import {
  fetchText,
  type AdapterRead,
  type ItemMeta,
  type KnownCatalog,
  type SourceItem,
  type TextResponse,
} from './source.ts';

const HOST = 'antiquewatch-carese.com';
const ORIGIN = 'https://www.antiquewatch-carese.com';
const PAUSE_MS = 1_000;

export type CareseCard = {
  url: string;
  itemNo: string;
  title: string;
  brand: string | null;
  priceYen: number | null;
  sold: boolean;
  rolex: boolean;
  pocket: boolean;
};

export type CareseProduct = {
  itemNo: string;
  title: string;
  brand: string | null;
  year: number | null;
  decade: boolean;
  caseSizeMm: number | null;
  priceCents: number | null;
  currency: 'JPY' | null;
  text: string;
  photoUrls: string[];
  forSale: boolean;
  pocket: boolean;
};

export type CareseIO = {
  fetchText?: (url: URL, accept: string) => Promise<TextResponse | null>;
  pause?: (ms: number) => Promise<void>;
  startPage?: number;
  maxPages?: number;
  budgetMs?: number;
  known?: KnownCatalog;
};

function decodeHtml(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, digits) => String.fromCodePoint(Number(digits)))
    .replace(/&nbsp;/gi, ' ');
}

function plain(value: string): string {
  return decodeHtml(value.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function hostOf(sourceUrl: string): string | null {
  try {
    return new URL(sourceUrl).hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
}

function yenAmount(raw: string): number | null {
  const match = raw.match(/([0-9][0-9,]*)/);
  if (!match) return null;
  const amount = Number(match[1].replace(/,/g, ''));
  return Number.isFinite(amount) && amount > 0 ? amount : null;
}

function rolexName(value: string): boolean {
  return /ロレックス|\brolex\b/i.test(value);
}

export function careseYear(raw: string): { year: number | null; decade: boolean } {
  const text = raw.trim();
  const decade = text.match(/((?:1[7-9]\d0|20[0-2]0))\s*'?s\b/i) ?? text.match(/(\d{4})\s*年代/);
  if (decade) return { year: Number(decade[1]), decade: true };
  const year = text.match(/\b(1[7-9]\d{2}|20\d{2})\b/);
  if (!year) return { year: null, decade: false };
  return { year: Number(year[1]), decade: false };
}

function widthMm(raw: string): number | null {
  const match = raw.match(/(\d+(?:\.\d+)?)\s*mm/i);
  if (!match) return null;
  const width = Number(match[1]);
  return Number.isFinite(width) ? width : null;
}

function specRows(html: string): Map<string, string> {
  const rows = new Map<string, string>();
  for (const match of html.matchAll(/<th>([^<]*)<\/th>\s*<td>([\s\S]*?)<\/td>/gi)) {
    const label = plain(match[1]);
    if (!label || rows.has(label)) continue;
    rows.set(label, plain(match[2]));
  }
  return rows;
}

function catalogueText(
  intro: string,
  rows: Map<string, string>,
  year: { year: number | null; decade: boolean },
  width: number | null,
): string {
  const lines: string[] = [];
  if (width != null) lines.push(`Case size: ${width}mm`);
  if (year.year != null) {
    lines.push(`Year: ${year.year}`);
    if (year.decade) lines.push(`${year.year}s`);
  }
  const style = rows.get('STYLE');
  if (style) lines.push(`Movement: ${style}`);
  if (style && /クォーツ|クオーツ|\bquartz\b/i.test(style)) lines.push('quartz');
  if (intro) lines.push(intro);
  for (const [label, value] of rows) {
    if (value) lines.push(`${label}: ${value}`);
  }
  return lines.join('\n');
}

function photoUrls(html: string): string[] {
  const block = html.split('id="item_slider"')[1]?.split('id="item_slider_thumb"')[0] ?? '';
  const urls: string[] = [];
  const seen = new Set<string>();
  for (const match of block.matchAll(/src="(https:\/\/www\.antiquewatch-carese\.com\/system\/wp-content\/uploads\/[^"]+)"/gi)) {
    const url = match[1];
    if (seen.has(url)) continue;
    seen.add(url);
    urls.push(url);
  }
  return urls;
}

function listUrl(page: number): URL {
  if (page <= 1) return new URL('/mens-watch', ORIGIN);
  return new URL(`/mens-watch/page/${page}`, ORIGIN);
}

export function parseCareseListing(html: string): CareseCard[] {
  const cards: CareseCard[] = [];
  const seen = new Set<string>();
  for (const part of html.split('<li><a href="').slice(1)) {
    const href = part.match(/^(https:\/\/www\.antiquewatch-carese\.com\/mens-watch\/[^"]+)"/i);
    if (!href || seen.has(href[1])) continue;
    if (!href[1].includes('.html') && !href[1].includes('/mens-watch/')) continue;
    seen.add(href[1]);
    const brand = plain(part.match(/class="ttl castoro">([\s\S]*?)<\/p>/i)?.[1] ?? '') || null;
    const model = plain(part.match(/class="ttl_s castoro">([\s\S]*?)<\/p>/i)?.[1] ?? '');
    const itemNo = plain(part.match(/class="ref figtree">([\s\S]*?)<\/p>/i)?.[1] ?? '').toLowerCase();
    const price = yenAmount(plain(part.match(/class="price cormo">([\s\S]*?)<span/i)?.[1] ?? ''));
    const title = [brand, model].filter(Boolean).join(' ');
    const url = href[1];
    cards.push({
      url,
      itemNo,
      title,
      brand,
      priceYen: price,
      sold: /class="status sold\b/i.test(part),
      rolex: rolexName(`${brand ?? ''}\n${model}`) || /\/mens-watch\/rolex\//i.test(url),
      pocket: /pocket-watch/i.test(url) || /懐中時計/.test(title) || /\bpocket\s*watch\b/i.test(title),
    });
  }
  return cards.filter((card) => card.itemNo || card.title);
}

export function parseCareseItem(html: string, pageUrl: string): CareseProduct | null {
  const rows = specRows(html);
  const itemNo = (rows.get('ITEM NO.') ?? pageUrl.match(/\/([a-z]{2}\d+)/i)?.[1] ?? '').toLowerCase();
  const brand = plain(html.match(/class="item_name_brand[^"]*"[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? '') || null;
  const model = plain(html.match(/class="item_name_type[^"]*"[^>]*>([\s\S]*?)<\/h2>/i)?.[1] ?? '');
  const title = [brand, model].filter(Boolean).join(' ') || itemNo || pageUrl;
  if (!itemNo && title === pageUrl) return null;
  const year = careseYear(rows.get('YEAR') ?? '');
  const width = widthMm(rows.get('SIZE') ?? '');
  const including = html.match(/class="tax_including"[\s\S]*?class="price_num[^"]*">\s*([0-9][0-9,]*)/i);
  const amount = including ? yenAmount(including[1]) : null;
  const intro = plain(html.match(/<div class="intro">([\s\S]*?)<\/div>/i)?.[1] ?? '');
  const sold = /class="status sold\b/i.test(html);
  const pocket = /pocket-watch/i.test(pageUrl);
  return {
    itemNo,
    title,
    brand,
    year: year.year,
    decade: year.decade,
    caseSizeMm: width,
    priceCents: amount == null ? null : amount * 100,
    currency: amount == null ? null : 'JPY',
    text: catalogueText(intro, rows, year, width),
    photoUrls: photoUrls(html),
    forSale: !sold && !pocket && amount != null && !rolexName(title),
    pocket,
  };
}

function heldCard(card: CareseCard): SourceItem {
  const meta: ItemMeta = {
    vendor: card.brand,
    productType: 'pocket watch',
    tags: [],
    sku: card.itemNo,
    photoCount: 0,
    publishedAt: null,
    updatedAt: null,
  };
  return {
    externalId: `carese:${card.itemNo || card.url}`,
    title: card.title,
    text: card.title,
    sourceUrl: card.url,
    photoUrls: [],
    priceCents: card.priceYen == null ? null : card.priceYen * 100,
    currency: card.priceYen == null ? null : 'JPY',
    available: true,
    holdReason: 'not_a_watch',
    meta,
  };
}

function mapProduct(product: CareseProduct, pageUrl: string, minPhotos: number): SourceItem | { skip: true; reason: string } {
  if (!product.forSale || product.pocket) return { skip: true, reason: product.pocket ? 'pocket' : 'not for sale' };
  const decision = classifyCatalogueItem({
    title: product.title,
    text: product.text,
    productType: null,
    tags: [],
    vendor: product.brand,
    sourceUrl: pageUrl,
  });
  if (decision.decision !== 'hold' && product.photoUrls.length < minPhotos) {
    return { skip: true, reason: `${product.photoUrls.length} photograph(s)` };
  }
  const meta: ItemMeta = {
    vendor: product.brand,
    productType: null,
    tags: [],
    sku: product.itemNo,
    photoCount: product.photoUrls.length,
    publishedAt: null,
    updatedAt: null,
  };
  return {
    externalId: `carese:${product.itemNo}`,
    title: product.title,
    text: product.text,
    sourceUrl: pageUrl,
    photoUrls: product.photoUrls,
    priceCents: product.priceCents,
    currency: product.currency,
    available: true,
    meta,
    ...(decision.decision === 'hold' ? { holdReason: decision.reason } : {}),
  };
}

async function loadPolicy(
  fetchBody: (url: URL, accept: string) => Promise<TextResponse | null>,
  pause: (ms: number) => Promise<void>,
) {
  const url = new URL('/robots.txt', ORIGIN);
  let response = await fetchBody(url, 'text/plain');
  if (!response || response.status === 429 || response.status >= 500) {
    await pause(PAUSE_MS);
    response = await fetchBody(url, 'text/plain');
  }
  if (!response) throw new CatalogueRefused('Could not read robots.txt, so this catalogue was not read.');
  return policyFromRobotsResponse(response.status, response.body);
}

export async function fetchCareseItems(
  sourceUrl: string,
  limit: number,
  minPhotos = 0,
  io: CareseIO = {},
): Promise<AdapterRead | null> {
  if (hostOf(sourceUrl) !== HOST) return null;
  const fetchBody = io.fetchText ?? fetchText;
  const pause = io.pause ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  const policy = await loadPolicy(fetchBody, pause);
  assertCrawlDelay(policy.crawlDelayMs);
  const take = createPacer({
    crawlDelayMs: policy.crawlDelayMs,
    floorMs: PAUSE_MS,
    budgetMs: io.budgetMs,
    pause,
  });
  const start = Math.max(1, Math.floor(io.startPage ?? 1));
  const readAll = io.maxPages == null || io.maxPages === 1;

  const unchangedExternalIds: string[] = [];
  const unfinished = (
    nextPage: number,
    items: SourceItem[] = [],
    skipped: AdapterRead['skipped'] = [],
  ): AdapterRead => ({ items, skipped, unchangedExternalIds, recognized: true, complete: false, nextPage });

  const load = async (url: URL): Promise<TextResponse | null | 'budget' | 'refused'> => {
    if (url.origin !== ORIGIN || !policy.allows(url)) return 'refused';
    if (!(await take())) return 'budget';
    return (await fetchBody(url, 'text/html')) ?? null;
  };

  const candidates: CareseCard[] = [];
  const skipped: AdapterRead['skipped'] = [];
  let quiet = 0;
  for (let page = 1; page <= 40; page += 1) {
    const url = listUrl(page);
    const response = await load(url);
    if (response === 'budget') return unfinished(start, [], skipped);
    if (response === 'refused') {
      throw new CatalogueRefused(`robots.txt does not allow ${url.pathname}, so this catalogue was not read.`);
    }
    if (!response || response.status < 200 || response.status >= 300) return unfinished(start, [], skipped);
    const cards = parseCareseListing(response.body);
    if (cards.length === 0) break;
    const live = cards.filter((card) => !card.sold);
    quiet = live.length === 0 ? quiet + 1 : 0;
    for (const card of cards) {
      if (card.sold) {
        if (start === 1) skipped.push({ sourceUrl: card.url, title: card.title || card.url, reason: 'sold', meta: null });
        continue;
      }
      if (card.rolex) {
        if (start === 1) skipped.push({ sourceUrl: card.url, title: card.title || card.url, reason: 'rolex', meta: null });
        continue;
      }
      candidates.push(card);
    }
    if (quiet >= 3) break;
  }

  const items: SourceItem[] = [];
  const slice = candidates.slice(start - 1);
  const known = io.known;
  let opened = 0;
  const cap = readAll ? limit : Math.max(1, Math.floor(io.maxPages ?? limit));
  for (let index = 0; index < slice.length; index += 1) {
    const nextPage = start + index;
    if (items.length >= limit || (!readAll && opened >= cap)) return unfinished(nextPage, items, skipped);
    const card = slice[index];
    const extId = `carese:${card.itemNo}`;
    if (known && (known.liveExternalIds.has(extId) || known.heldExternalIds.has(extId))) {
      unchangedExternalIds.push(extId);
      continue;
    }
    if (card.pocket) {
      items.push(heldCard(card));
      continue;
    }
    const page = new URL(card.url);
    const response = await load(page);
    if (response === 'budget') return unfinished(nextPage, items, skipped);
    if (response === 'refused') {
      throw new CatalogueRefused(`robots.txt does not allow ${page.pathname}, so this catalogue was not read.`);
    }
    if (!response || response.status < 200 || response.status >= 300) return unfinished(nextPage, items, skipped);
    opened += 1;
    const product = parseCareseItem(response.body, page.toString());
    if (!product) return unfinished(nextPage, items, skipped);
    const mapped = mapProduct(product, page.toString(), minPhotos);
    if ('skip' in mapped) {
      skipped.push({
        sourceUrl: page.toString(),
        title: product.title,
        reason: 'reason' in mapped ? mapped.reason : 'not for sale',
        meta: null,
      });
      continue;
    }
    items.push(mapped);
  }

  return { items, skipped, unchangedExternalIds, recognized: true, complete: true };
}
