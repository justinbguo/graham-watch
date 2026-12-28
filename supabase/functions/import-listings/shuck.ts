import { caseMeasurementMm } from './caseWidth.ts';
import { classifyCatalogueItem } from './nonwatch.ts';
import {
  assertCrawlDelay,
  CatalogueRefused,
  createPacer,
  fetchRobots,
  policyFromRobotsResponse,
  ROBOTS_BACKOFF_MS,
} from './robots.ts';
import {
  fetchText,
  productKey,
  type AdapterRead,
  type ItemMeta,
  type KnownCatalog,
  type SourceItem,
  type TextResponse,
} from './source.ts';

const HOST = 'shucktheoyster.com';
const ORIGIN = 'https://www.shucktheoyster.com';
const LIST_PATH = '/portfolio-category/vintage-watches/';
const PAUSE_MS = 1_000;
const MAX_LIST_PAGES = 40;

export type ShuckCard = {
  url: string;
  title: string;
  sold: boolean;
  parts: boolean;
};

export type ShuckProduct = {
  slug: string;
  title: string;
  year: number | null;
  decade: boolean;
  caseSizeMm: number | null;
  priceCents: number | null;
  currency: 'EUR' | null;
  text: string;
  photoUrls: string[];
  forSale: boolean;
  parts: boolean;
};

export type ShuckIO = {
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
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, digits: string) => String.fromCodePoint(Number(digits)))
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

function listUrl(page: number): URL {
  if (page <= 1) return new URL(LIST_PATH, ORIGIN);
  return new URL(`${LIST_PATH}page/${page}/`, ORIGIN);
}

function euroCents(raw: string): number | null {
  const compact = raw.replace(/\s+/g, '');
  const match = compact.match(/(\d{1,3}(?:[.,]\d{3})+|\d+)(?:[.,](\d{2}))?€/)
    ?? compact.match(/€(\d{1,3}(?:[.,]\d{3})+|\d+)/)
    ?? raw.match(/(\d{1,3}(?:[.,]\d{3})+|\d+)\s*EUR/i);
  if (!match) return null;
  const euros = Number(match[1].replace(/[.,](?=\d{3}\b)/g, ''));
  return Number.isFinite(euros) && euros > 0 ? euros * 100 : null;
}

function yearOf(raw: string): { year: number | null; decade: boolean } {
  const decade = raw.match(/\b((?:18|19|20)\d0)s\b/i);
  if (decade) return { year: Number(decade[1]), decade: true };
  const year = raw.match(/\b((?:18|19|20)\d{2})\b/);
  if (!year) return { year: null, decade: false };
  return { year: Number(year[1]), decade: false };
}

function specRows(html: string): Map<string, string> {
  const rows = new Map<string, string>();
  for (const match of html.matchAll(/<div class="col-sm-2">\s*([A-Z]+)\s*<\/div>\s*<div class="col-sm-10">([\s\S]*?)<\/div>/gi)) {
    const label = plain(match[1]);
    if (!label || rows.has(label)) continue;
    rows.set(label, plain(match[2]));
  }
  return rows;
}

function gallery(html: string): string[] {
  const urls: string[] = [];
  const seen = new Set<string>();
  const push = (raw: string) => {
    if (!/\.(?:jpe?g|png|webp)$/i.test(raw)) return;
    if (/-\d+x\d+\./i.test(raw)) return;
    if (/Logo|Favicon|arrow-/i.test(raw)) return;
    if (seen.has(raw)) return;
    seen.add(raw);
    urls.push(raw);
  };
  for (const match of html.matchAll(/<a\b[^>]*class="[^"]*e-gallery-item[^"]*"[^>]*href="([^"]+)"/gi)) {
    push(match[1]);
  }
  for (const match of html.matchAll(/href="([^"]+)"[^>]*class="[^"]*e-gallery-item[^"]*"/gi)) {
    push(match[1]);
  }
  const featured = html.match(/<meta\s+property="og:image"\s+content="([^"]+)"/i)?.[1];
  if (featured) push(featured);
  return urls;
}

function categories(html: string): string[] {
  return [...html.matchAll(/portfolio_category-([a-z0-9-]+)/gi)].map((match) => match[1].toLowerCase());
}

function catalogueText(
  intro: string,
  rows: Map<string, string>,
  year: { year: number | null; decade: boolean },
  size: number | null,
): string {
  const lines: string[] = [];
  if (year.year != null) {
    lines.push(`Year: ${year.year}`);
    if (year.decade) lines.push(`${year.year}s`);
  }
  if (size != null) lines.push(`Case size: ${size}mm`);
  if (intro) lines.push(intro);
  for (const label of ['DIAL', 'CASE', 'DIAMETER', 'MOVEMENT', 'BRACELET', 'CONDITION', 'PRICE']) {
    const value = rows.get(label);
    if (value) lines.push(`${label}: ${value}`);
  }
  const movement = rows.get('MOVEMENT') ?? '';
  if (/\bquartz\b/i.test(movement)) {
    lines.push('Movement: quartz');
    lines.push('quartz');
  } else if (movement) {
    lines.push(`Movement: ${movement}`);
  }
  return lines.join('\n');
}

export function parseShuckListing(html: string): ShuckCard[] | null {
  if (!html.includes('portfolio_list_masonry') && !html.includes('thumb_text_title')) return null;
  const cards: ShuckCard[] = [];
  const seen = new Set<string>();
  for (const match of html.matchAll(/<li class="item ([^"]*)">\s*<a href="([^"]+)">([\s\S]*?)<\/a>\s*<\/li>/gi)) {
    const classes = match[1].toLowerCase().split(/\s+/);
    const url = match[2];
    if (seen.has(url)) continue;
    seen.add(url);
    const body = match[3];
    const title = plain(body.match(/thumb_text_title">([\s\S]*?)<\/div>/i)?.[1] ?? '') || url;
    cards.push({
      url,
      title,
      sold: /sold_text/i.test(body) || />\s*SOLD\s*</i.test(body),
      parts: classes.includes('parts'),
    });
  }
  return cards;
}

export function parseShuckItem(html: string, pageUrl: string): ShuckProduct | null {
  const title = plain(html.match(/<h1 class="page_title">([\s\S]*?)<\/h1>/i)?.[1] ?? '');
  if (!title) return null;
  const rows = specRows(html);
  const intro = plain(html.match(/<div class="desc">([\s\S]*?)<\/div>/i)?.[1] ?? '');
  const year = yearOf(`${intro}\n${title}`);
  const size = caseMeasurementMm((rows.get('DIAMETER') ?? '').replace(/(\d),(\d)/g, '$1.$2'));
  const priceCents = euroCents(rows.get('PRICE') ?? html.match(/product_price">([^<]+)/i)?.[1] ?? '');
  const sold = /sold_single_page/i.test(html) || />\s*SOLD\s*</i.test(html);
  const slug = pageUrl.replace(/\/+$/, '').split('/').pop() ?? pageUrl;
  const parts = categories(html).includes('parts');
  return {
    slug,
    title,
    year: year.year,
    decade: year.decade,
    caseSizeMm: size,
    priceCents,
    currency: priceCents == null ? null : 'EUR',
    text: catalogueText(intro, rows, year, size),
    photoUrls: gallery(html),
    forSale: !sold && !parts && priceCents != null,
    parts,
  };
}

function mapProduct(
  product: ShuckProduct,
  pageUrl: string,
  minPhotos: number,
): SourceItem | { skip: true; reason: string; title: string } {
  if (product.parts) return { skip: true, reason: 'parts', title: product.title };
  if (!product.forSale) return { skip: true, reason: 'not for sale', title: product.title };
  const decision = classifyCatalogueItem({
    title: product.title,
    text: product.text,
    productType: null,
    tags: [],
    vendor: null,
    sourceUrl: pageUrl,
  });
  if (decision.decision !== 'hold' && product.photoUrls.length < minPhotos) {
    return {
      skip: true,
      reason: `${product.photoUrls.length} photograph(s), under the ${minPhotos} a catalogue row needs`,
      title: product.title,
    };
  }
  const meta: ItemMeta = {
    vendor: null,
    productType: null,
    tags: [],
    sku: product.slug,
    photoCount: product.photoUrls.length,
    publishedAt: null,
    updatedAt: null,
  };
  return {
    externalId: `shuck:${product.slug}`,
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
  const response = await fetchRobots(new URL('/robots.txt', ORIGIN), fetchBody, pause);
  if (!response) throw new CatalogueRefused('Could not read robots.txt, so this catalogue was not read.');
  return policyFromRobotsResponse(response.status, response.body);
}

export async function fetchShuckItems(
  sourceUrl: string,
  limit: number,
  minPhotos = 0,
  io: ShuckIO = {},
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
  const unfinished = (
    nextPage: number,
    items: SourceItem[] = [],
    skipped: AdapterRead['skipped'] = [],
  ): AdapterRead => ({
    items,
    skipped,
    unchangedUrlKeys: [],
    recognized: true,
    complete: false,
    nextPage,
  });

  const load = async (url: URL): Promise<TextResponse | null | 'budget' | 'refused'> => {
    if (url.origin !== ORIGIN || !policy.allows(url)) return 'refused';
    if (!(await take())) return 'budget';
    let response = (await fetchBody(url, 'text/html')) ?? null;
    if (response?.status === 429) {
      for (const wait of ROBOTS_BACKOFF_MS) {
        const delay = Math.min(Math.max(wait, response.retryAfterMs ?? 0), 90_000);
        await pause(delay);
        if (!(await take())) return 'budget';
        response = (await fetchBody(url, 'text/html')) ?? null;
        if (response?.status !== 429) break;
      }
    }
    return response;
  };

  const candidates: ShuckCard[] = [];
  const skipped: AdapterRead['skipped'] = [];
  for (let page = 1; page <= MAX_LIST_PAGES; page += 1) {
    const url = listUrl(page);
    const response = await load(url);
    if (response === 'budget') return unfinished(start, [], skipped);
    if (response === 'refused') {
      throw new CatalogueRefused(`robots.txt does not allow ${url.pathname}, so this catalogue was not read.`);
    }
    if (!response) return unfinished(start, [], skipped);
    if (response.status === 404) break;
    if (response.status < 200 || response.status >= 300) return unfinished(start, [], skipped);
    const cards = parseShuckListing(response.body);
    if (!cards) return unfinished(start, [], skipped);
    if (cards.length === 0) break;
    for (const card of cards) {
      if (card.sold) {
        if (start === 1) skipped.push({ sourceUrl: card.url, title: card.title, reason: 'sold', meta: null });
        continue;
      }
      if (card.parts) {
        if (start === 1) skipped.push({ sourceUrl: card.url, title: card.title, reason: 'parts', meta: null });
        continue;
      }
      candidates.push(card);
    }
  }

  const items: SourceItem[] = [];
  const unchangedUrlKeys: string[] = [];
  const slice = candidates.slice(start - 1);
  const known = io.known;
  let opened = 0;
  const cap = readAll ? limit : Math.max(1, Math.floor(io.maxPages ?? limit));
  for (let index = 0; index < slice.length; index += 1) {
    const nextPage = start + index;
    if (items.length >= limit || (!readAll && opened >= cap)) {
      return { ...unfinished(nextPage, items, skipped), unchangedUrlKeys };
    }
    const card = slice[index];
    const page = new URL(card.url);
    const key = productKey(page.toString());
    if (known && (known.liveUrlKeys.has(key) || known.heldUrlKeys.has(key))) {
      unchangedUrlKeys.push(key);
      continue;
    }
    const response = await load(page);
    if (response === 'budget') return { ...unfinished(nextPage, items, skipped), unchangedUrlKeys };
    if (response === 'refused') {
      throw new CatalogueRefused(`robots.txt does not allow ${page.pathname}, so this catalogue was not read.`);
    }
    if (!response || response.status === 429 || response.status >= 500) {
      return { ...unfinished(nextPage, items, skipped), unchangedUrlKeys };
    }
    if (response.status < 200 || response.status >= 300) {
      skipped.push({
        sourceUrl: page.toString(),
        title: card.title,
        reason: 'product page did not answer',
        meta: null,
      });
      continue;
    }
    opened += 1;
    const product = parseShuckItem(response.body, page.toString());
    if (!product) {
      skipped.push({
        sourceUrl: page.toString(),
        title: card.title,
        reason: 'no product details',
        meta: null,
      });
      continue;
    }
    const mapped = mapProduct(product, page.toString(), minPhotos);
    if ('skip' in mapped) {
      skipped.push({
        sourceUrl: page.toString(),
        title: mapped.title,
        reason: mapped.reason,
        meta: null,
      });
      continue;
    }
    items.push(mapped);
  }

  return { items, skipped, unchangedUrlKeys, recognized: true, complete: true };
}
