import { caseMeasurementMm } from './caseWidth.ts';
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

const HOST = 'watchnet.co.jp';
const ORIGIN = 'https://www.watchnet.co.jp';
const PAUSE_MS = 1_000;

const BADGES = ['sold', 'hold', 'consigned'] as const;
export type WatchnetBadge = (typeof BADGES)[number];

export type WatchnetCard = {
  url: string;
  viewId: string;
  title: string;
  badges: WatchnetBadge[];
  priceYens: number[];
};

export type WatchnetStatus = 'sale' | WatchnetBadge;

export type WatchnetProduct = {
  viewId: string;
  title: string;
  brand: string | null;
  model: string | null;
  reference: string | null;
  productNo: string | null;
  year: number | null;
  decade: boolean;
  caseSizeMm: number | null;
  priceCents: number | null;
  currency: 'JPY' | null;
  text: string;
  photoUrls: string[];
  status: WatchnetStatus;
  forSale: boolean;
};

export type WatchnetIO = {
  fetchText?: (url: URL, accept: string) => Promise<TextResponse | null>;
  pause?: (ms: number) => Promise<void>;
  startPage?: number;
  maxPages?: number;
  budgetMs?: number;
  known?: KnownCatalog;
};

type Candidate = {
  url: string;
  viewId: string;
  title: string;
  productType: string | null;
};

const SPEC_LABELS = [
  'Manufacturer',
  'Model',
  'Reference no.',
  'Caliber',
  'Movement type',
  'Material',
  'Case size',
  'Dial',
] as const;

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

function yen(value: string): number | null {
  const match = value.match(/(?:¥|&yen;)\s*([0-9][0-9,]*)/);
  if (!match) return null;
  const amount = Number(match[1].replace(/,/g, ''));
  return Number.isFinite(amount) && amount > 0 ? amount : null;
}

function badgesIn(html: string, prefix: string): WatchnetBadge[] {
  return BADGES.filter((badge) => html.includes(`${prefix}--${badge}`));
}

function viewIdOf(raw: string, base: string): string | null {
  try {
    const url = new URL(raw, base);
    if (url.hostname.replace(/^www\./, '') !== HOST) return null;
    return url.pathname.match(/^\/en\/item\/view\/(\d+)\/?$/)?.[1] ?? null;
  } catch {
    return null;
  }
}

function availabilitySkip(badges: readonly WatchnetBadge[], priced: boolean): string | null {
  if (badges.includes('sold')) return 'sold';
  if (badges.includes('hold')) return 'hold';
  if (badges.includes('consigned') && !priced) return 'consigned with no price';
  if (!priced) return 'no price';
  return null;
}

export function parseWatchnetListing(html: string, pageUrl: string): { cards: WatchnetCard[]; lastPage: number } {
  const cards: WatchnetCard[] = [];
  const seen = new Set<string>();
  for (const part of html.split(/<li\b[^>]*class="list-item__item\b/).slice(1)) {
    const href = part.match(/href="([^"]*\/en\/item\/view\/\d+[^"]*)"/i)?.[1];
    const viewId = href ? viewIdOf(href, pageUrl) : null;
    if (!viewId || seen.has(viewId)) continue;
    seen.add(viewId);
    const title = plain(part.match(/list-item__ttl">([\s\S]*?)<\/p>/i)?.[1] ?? '');
    const priceYens: number[] = [];
    for (const match of part.matchAll(/list-item__price-number">\s*(?:&yen;|¥)\s*([0-9][0-9,]*)/gi)) {
      const amount = Number(match[1].replace(/,/g, ''));
      if (Number.isFinite(amount) && amount > 0) priceYens.push(amount);
    }
    cards.push({
      url: `${ORIGIN}/en/item/view/${viewId}`,
      viewId,
      title,
      badges: badgesIn(part, 'list-item__cat'),
      priceYens,
    });
  }
  const pages = [...html.matchAll(/sell_state:sell\/page:(\d+)/g)].map((match) => Number(match[1]));
  return { cards, lastPage: pages.length > 0 ? Math.max(...pages) : 1 };
}

function specRows(html: string): Map<string, string> {
  const rows = new Map<string, string>();
  for (const match of html.matchAll(/<tr>\s*<th>([^<]*)<\/th>\s*<td>([\s\S]*?)<\/td>\s*<\/tr>/gi)) {
    const label = plain(match[1]);
    if (!label || rows.has(label)) continue;
    rows.set(label, plain(match[2]));
  }
  return rows;
}

function sellingYen(html: string): number | null {
  let plainPrice: number | null = null;
  for (const match of html.matchAll(/<p\b([^>]*)>([\s\S]*?)<\/p>/gi)) {
    const className = match[1].match(/class=["']([^"']+)["']/i)?.[1] ?? '';
    const classes = className.split(/\s+/);
    if (!classes.includes('price')) continue;
    if (classes.includes('price--linethrough') || classes.includes('price-outtax')) continue;
    const amount = yen(match[2]);
    if (amount == null) continue;
    if (/with\s*tax/i.test(match[2])) return amount;
    plainPrice = amount;
  }
  return plainPrice;
}

export function watchnetYear(raw: string | null | undefined): { year: number | null; decade: boolean } {
  const text = (raw ?? '').trim();
  if (!text) return { year: null, decade: false };
  const decade = text.match(/\b((?:1[7-9]\d0|20[0-2]0))\s*'?s\b/i);
  if (decade) return { year: Number(decade[1]), decade: true };
  const year = text.match(/\b(1[7-9]\d{2}|20\d{2})\b/);
  if (!year) return { year: null, decade: false };
  const value = Number(year[1]);
  if (value < 1700 || value > 2026) return { year: null, decade: false };
  return { year: value, decade: false };
}

function caseSizeMm(raw: string | null | undefined): number | null {
  return caseMeasurementMm(raw ?? '');
}

function gallery(html: string, pageUrl: string): string[] {
  const block = html.match(/id=["']slider-gallery["'][\s\S]*?<\/ul>/i)?.[0] ?? '';
  const urls: string[] = [];
  const seen = new Set<string>();
  for (const match of block.matchAll(/<a\b[^>]*href=["']([^"']+)["']/gi)) {
    try {
      const url = new URL(match[1], pageUrl);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') continue;
      url.protocol = 'https:';
      url.hash = '';
      const key = url.toString();
      if (seen.has(key)) continue;
      seen.add(key);
      urls.push(key);
    } catch {
      continue;
    }
  }
  return urls;
}

function catalogueText(
  rows: Map<string, string>,
  description: string,
  year: { year: number | null; decade: boolean },
): string {
  const lines: string[] = [];
  if (description) lines.push(description);
  for (const label of SPEC_LABELS) {
    const value = rows.get(label);
    if (value) lines.push(`${label}: ${value}`);
  }
  if (year.year != null) {
    lines.push(`Year: ${year.year}`);
    if (year.decade) lines.push(`${year.year}s`);
  }
  if (/\bquartz\b/i.test(rows.get('Movement type') ?? '')) lines.push('quartz');
  return lines.join('\n');
}

export function parseWatchnetItem(html: string, pageUrl: string): WatchnetProduct | null {
  const viewId = viewIdOf(pageUrl, pageUrl);
  const title = plain(html.match(/content-itemdetail__ttl">([\s\S]*?)<\/h1>/i)?.[1] ?? '');
  const rows = specRows(html);
  if (!viewId || (!title && !rows.get('Manufacturer'))) return null;
  const year = watchnetYear(rows.get('Year of Manufacture'));
  const description = plain(html.match(/content-itemdetail__html[\s\S]*?>([\s\S]*?)<\/div>/i)?.[1] ?? '');
  const amount = sellingYen(html);
  const badges = badgesIn(html, 'content-itemdetail__cat');
  const status: WatchnetStatus = badges[0] ?? 'sale';
  const priceCents = amount == null ? null : amount * 100;
  return {
    viewId,
    title: title || rows.get('Manufacturer') || pageUrl,
    brand: rows.get('Manufacturer') ?? null,
    model: rows.get('Model') ?? null,
    reference: rows.get('Reference no.') ?? null,
    productNo: rows.get('Product no.') ?? null,
    year: year.year,
    decade: year.decade,
    caseSizeMm: caseSizeMm(rows.get('Case size')),
    priceCents,
    currency: amount == null ? null : 'JPY',
    text: catalogueText(rows, description, year),
    photoUrls: gallery(html, pageUrl),
    status,
    forSale: availabilitySkip(badges, priceCents != null) == null,
  };
}

function categories(html: string, origin: string): { id: string; label: string }[] {
  const found: { id: string; label: string }[] = [];
  const seen = new Set<string>();
  for (const match of html.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    let url: URL;
    try {
      url = new URL(match[1], origin);
    } catch {
      continue;
    }
    const id = url.pathname.replace(/\/+$/, '').match(/^\/en\/item\/index\/(\d+)$/)?.[1];
    if (!id || seen.has(id)) continue;
    seen.add(id);
    found.push({ id, label: plain(match[2]) });
  }
  return found;
}

function sellPage(origin: string, id: string, sample: string | null, page: number): URL {
  if (sample) {
    const url = new URL(sample, origin);
    url.pathname = url.pathname.replace(/page:\d+/, `page:${page}`);
    return url;
  }
  return new URL(
    `/en/item/index/${id}/sell_state:sell/page:${page}/sort:CatalogBox.datetime5/direction:desc`,
    origin,
  );
}

function blockedPath(url: URL): boolean {
  return url.pathname.startsWith('/media/') || url.pathname.startsWith('/admin/') || url.pathname.startsWith('/data_files/');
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

function mapProduct(
  product: WatchnetProduct,
  pageUrl: string,
  minPhotos: number,
  productType: string | null,
): SourceItem | { skip: true; reason: string; title: string } {
  const reason = availabilitySkip(product.status === 'sale' ? [] : [product.status], product.priceCents != null);
  if (reason) return { skip: true, reason, title: product.title };
  const decision = classifyCatalogueItem({
    title: product.title,
    text: product.text,
    productType,
    tags: [],
    vendor: product.brand,
    sourceUrl: pageUrl,
  });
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
    productType,
    tags: [],
    sku: product.productNo,
    photoCount: product.photoUrls.length,
    publishedAt: null,
    updatedAt: null,
  };
  return {
    externalId: `watchnet:${product.viewId}`,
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

export async function fetchWatchnetItems(
  sourceUrl: string,
  limit: number,
  minPhotos = 0,
  io: WatchnetIO = {},
): Promise<AdapterRead | null> {
  if (hostOf(sourceUrl) !== HOST) return null;
  const fetchBody = io.fetchText ?? fetchText;
  const pause = io.pause ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  const policy = await loadPolicy(ORIGIN, fetchBody, pause);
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

  const unchangedExternalIds: string[] = [];
  const unfinished = (
    nextPage: number,
    items: SourceItem[] = [],
    skipped: AdapterRead['skipped'] = [],
  ): AdapterRead => ({
    items,
    skipped,
    unchangedExternalIds,
    recognized: true,
    complete: false,
    nextPage,
  });

  const load = async (url: URL, accept: string): Promise<TextResponse | null | 'budget' | 'refused'> => {
    if (url.origin !== ORIGIN || blockedPath(url) || !policy.allows(url)) return 'refused';
    if (!(await take())) return 'budget';
    return (await fetchBody(url, accept)) ?? null;
  };

  const homeUrl = new URL('/en/', ORIGIN);
  const home = await load(homeUrl, 'text/html');
  if (home === 'budget') return unfinished(start);
  if (home === 'refused') {
    throw new CatalogueRefused(`robots.txt does not allow ${homeUrl.pathname}, so this catalogue was not read.`);
  }
  if (!home || home.status < 200 || home.status >= 300) return unfinished(start);
  const groups = categories(home.body, ORIGIN);
  if (groups.length === 0) {
    throw new CatalogueRefused('The English index did not list any categories, so this catalogue was not read.');
  }

  const candidates: Candidate[] = [];
  const skipped: AdapterRead['skipped'] = [];
  const seen = new Set<string>();
  for (const group of groups) {
    const firstUrl = new URL(`/en/item/index/${group.id}/sell_state:sell`, ORIGIN);
    const first = await load(firstUrl, 'text/html');
    if (first === 'budget') return unfinished(start);
    if (first === 'refused') {
      throw new CatalogueRefused(`robots.txt does not allow ${firstUrl.pathname}, so this catalogue was not read.`);
    }
    if (!first || first.status < 200 || first.status >= 300) return unfinished(start);
    const parsed = parseWatchnetListing(first.body, firstUrl.toString());
    const sample = first.body.match(/href="([^"]*sell_state:sell\/page:\d+[^"]*)"/)?.[1] ?? null;
    const pages = [parsed];
    for (let page = 2; page <= parsed.lastPage; page += 1) {
      const next = sellPage(ORIGIN, group.id, sample, page);
      const response = await load(next, 'text/html');
      if (response === 'budget') return unfinished(start);
      if (response === 'refused') {
        throw new CatalogueRefused(
          `robots.txt does not allow ${next.pathname}, so this catalogue was not read.`,
        );
      }
      if (!response || response.status < 200 || response.status >= 300) return unfinished(start);
      pages.push(parseWatchnetListing(response.body, next.toString()));
    }
    for (const listing of pages) {
      for (const card of listing.cards) {
        if (seen.has(card.viewId)) continue;
        seen.add(card.viewId);
        const reason = availabilitySkip(card.badges, card.priceYens.length > 0);
        if (reason) {
          if (start === 1) {
            skipped.push({
              sourceUrl: card.url,
              title: card.title || card.url,
              reason,
              meta: null,
            });
          }
          continue;
        }
        candidates.push({
          url: card.url,
          viewId: card.viewId,
          title: card.title,
          productType: group.label || null,
        });
      }
    }
  }

  const items: SourceItem[] = [];
  const slice = candidates.slice(start - 1);
  const known = io.known;
  let opened = 0;
  for (let index = 0; index < slice.length; index += 1) {
    const nextPage = start + index;
    if (items.length >= limit || (!readAll && opened >= cap)) {
      return unfinished(nextPage, items, skipped);
    }
    const candidate = slice[index];
    const extId = `watchnet:${candidate.viewId}`;
    if (known && (known.liveExternalIds.has(extId) || known.heldExternalIds.has(extId))) {
      unchangedExternalIds.push(extId);
      continue;
    }
    const page = new URL(candidate.url);
    const response = await load(page, 'text/html');
    if (response === 'budget') return unfinished(nextPage, items, skipped);
    if (response === 'refused') {
      throw new CatalogueRefused(`robots.txt does not allow ${page.pathname}, so this catalogue was not read.`);
    }
    if (!response || response.status < 200 || response.status >= 300) {
      return unfinished(nextPage, items, skipped);
    }
    opened += 1;
    const product = parseWatchnetItem(response.body, page.toString());
    if (!product) return unfinished(nextPage, items, skipped);
    const mapped = mapProduct(product, page.toString(), minPhotos, candidate.productType);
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

  return { items, skipped, unchangedExternalIds, recognized: true, complete: true };
}
