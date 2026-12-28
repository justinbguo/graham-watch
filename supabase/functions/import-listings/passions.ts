import { caseMeasurementMm } from './caseWidth.ts';
import { classifyCatalogueItem } from './nonwatch.ts';
import {
  assertCrawlDelay,
  CatalogueRefused,
  createPacer,
  fetchRobots,
  policyFromRobotsResponse,
  type RobotsPolicy,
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

const HOST = 'passions.com.sg';
const ORIGIN = 'https://www.passions.com.sg';
const LIST_PATH = '/v2/catalogue/vintage-watches';
const V2_ROBOTS_PATH = '/v2/robots.txt';
const PAUSE_MS = 10_000;

export type PassionsCard = {
  url: string;
  title: string;
  stockNo: string;
  priceCents: number | null;
  status: string;
  available: boolean;
  rolex: boolean;
};

export type PassionsProduct = {
  stockNo: string;
  title: string;
  brand: string | null;
  reference: string | null;
  year: number | null;
  caseSizeMm: number | null;
  gender: string | null;
  priceCents: number | null;
  currency: 'SGD' | null;
  text: string;
  photoUrls: string[];
  forSale: boolean;
};

export type PassionsIO = {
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

export function passionsPriceCents(raw: string): number | null {
  const match = raw.match(/S\$\s*([0-9][0-9,]*(?:\.\d{1,2})?)/i);
  if (!match) return null;
  const amount = Number(match[1].replace(/,/g, ''));
  if (!Number.isFinite(amount) || amount <= 0) return null;
  return Math.round(amount * 100);
}

function availableStatus(status: string): boolean {
  return /available\s+for\s+order/i.test(status);
}

function soldStatus(status: string): boolean {
  return /\bsold\b/i.test(status) || /out\s+of\s+stock/i.test(status);
}

function rolexName(title: string, stockNo: string): boolean {
  return /\brolex\b/i.test(title) || /rolex/i.test(stockNo);
}

function fieldValue(html: string, label: string): string | null {
  const pattern = new RegExp(
    `field-label-inline-first">${label}:?(?:&nbsp;)?</div>([^<]*)`,
    'i',
  );
  const match = html.match(pattern);
  const value = match ? plain(match[1]) : '';
  return value || null;
}

function detailRows(html: string): Map<string, string> {
  const rows = new Map<string, string>();
  const table = html.match(/id="watch_details"[\s\S]*?<table[^>]*>([\s\S]*?)<\/table>/i)?.[1] ?? '';
  for (const match of table.matchAll(
    /<td class="field-label-inline-first"[^>]*>([\s\S]*?)<\/td>\s*<td>([\s\S]*?)<\/td>/gi,
  )) {
    const label = plain(match[1]);
    if (!label || rows.has(label)) continue;
    rows.set(label, plain(match[2]));
  }
  return rows;
}

export function passionsYear(title: string, yearField: string | null): number | null {
  const fromTitle = title.match(/\b(?:c\.?|circa)\s*((?:18|19|20)\d{2})s?\b/i)
    ?? title.match(/\b((?:18|19)\d{2})s\b/i);
  if (fromTitle) return Number(fromTitle[1]);
  const fromField = (yearField ?? '').match(/\b((?:18|19|20)\d{2})\b/);
  if (fromField) return Number(fromField[1]);
  const loose = title.match(/\b((?:18|19)\d{2})\b/);
  return loose ? Number(loose[1]) : null;
}

function brandFromTitle(title: string): string | null {
  const stripped = title.replace(/^(?:c\.?|circa)\s*(?:18|19|20)\d{2}s?\s+/i, '').trim();
  const match = stripped.match(/^([A-Za-z][A-Za-z.&' -]{1,40}?)(?:\s+\d|\s+Ref|\s+with|\s+in\b|,|$)/);
  const brand = (match?.[1] ?? stripped.split(/\s+/).slice(0, 2).join(' ')).trim();
  return brand || null;
}

function gallery(html: string): string[] {
  const urls: string[] = [];
  const seen = new Set<string>();
  for (const match of html.matchAll(/href="(https:\/\/www\.passions\.com\.sg\/v2\/files\/imagecache\/watermark\/[^"]+)"/gi)) {
    const url = match[1];
    if (seen.has(url)) continue;
    seen.add(url);
    urls.push(url);
  }
  return urls;
}

function catalogueText(
  title: string,
  product: {
    stockNo: string;
    reference: string | null;
    year: number | null;
    caseSizeMm: number | null;
    gender: string | null;
    yearField: string | null;
    description: string;
    rows: Map<string, string>;
  },
): string {
  const lines = [title, `Stock No: ${product.stockNo}`];
  if (product.reference) lines.push(`Reference: ${product.reference}`);
  if (product.year != null) lines.push(`Year: ${product.year}`);
  if (product.yearField) lines.push(product.yearField);
  if (product.caseSizeMm != null) lines.push(`Case size: ${product.caseSizeMm}mm`);
  if (product.gender) lines.push(`Gender: ${product.gender}`);
  for (const [label, value] of product.rows) lines.push(`${label}: ${value}`);
  if (product.description) lines.push(product.description);
  return lines.join('\n');
}

export function parsePassionsListing(html: string, pageUrl: string): PassionsCard[] | null {
  if (!html.includes('view-item-taxonomy_term') && !html.includes('uc_products_sell_price')) return null;
  const cards: PassionsCard[] = [];
  const seen = new Set<string>();
  for (const match of html.matchAll(/<div class='view-item view-item-taxonomy_term'>([\s\S]*?)<\/div><\/div>/gi)) {
    const block = match[1];
    const href = block.match(/href="([^"]+)"/i)?.[1];
    if (!href) continue;
    let url: string;
    try {
      url = new URL(href, pageUrl).toString();
    } catch {
      continue;
    }
    if (seen.has(url)) continue;
    seen.add(url);
    const title = plain(block.match(/view-data-node_title[\s\S]*?<a\b[^>]*>([\s\S]*?)<\/a>/i)?.[1] ?? '');
    const stockNo = plain(block.match(/view-data-uc_products_model[\s\S]*?<a\b[^>]*>([\s\S]*?)<\/a>/i)?.[1] ?? '');
    const priceCents = passionsPriceCents(plain(block.match(/view-data-uc_products_sell_price[^>]*>([\s\S]*?)<\/div>/i)?.[1] ?? ''));
    const status = plain(block.match(/view-data-node_data_field_status_field_status_value[^>]*>([^<]*)/i)?.[1] ?? '');
    cards.push({
      url,
      title: title || stockNo || url,
      stockNo,
      priceCents,
      status,
      available: availableStatus(status) && priceCents != null,
      rolex: rolexName(title, stockNo),
    });
  }
  return cards;
}

export function parsePassionsItem(html: string, pageUrl: string): PassionsProduct | null {
  const stockNo = plain(html.match(/Stock No:<\/label>\s*([^<]+)/i)?.[1] ?? '');
  if (!stockNo) return null;
  const title = plain(html.match(/<h2 class="watchname">[\s\S]*?<a\b[^>]*>([\s\S]*?)<\/a>/i)?.[1] ?? '') || stockNo;
  const priceCents = passionsPriceCents(plain(html.match(/Our Price:<\/label>\s*([^<]+)/i)?.[1] ?? ''));
  const status = fieldValue(html, 'Status') ?? '';
  const yearField = fieldValue(html, 'Year');
  const gender = fieldValue(html, 'Gender');
  const reference = fieldValue(html, 'Model Ref');
  const rows = detailRows(html);
  const dimensions = rows.get('Dimensions') ?? '';
  const caseSizeMm = caseMeasurementMm(dimensions) ?? caseMeasurementMm(title);
  const description = plain(html.match(/id="feature-body"[\s\S]*?<h3[\s\S]*?<\/h3>([\s\S]*?)<\/div>/i)?.[1] ?? '');
  const year = passionsYear(title, yearField);
  return {
    stockNo,
    title,
    brand: brandFromTitle(title),
    reference,
    year,
    caseSizeMm,
    gender,
    priceCents,
    currency: priceCents == null ? null : 'SGD',
    text: catalogueText(title, {
      stockNo,
      reference,
      year,
      caseSizeMm,
      gender,
      yearField,
      description,
      rows,
    }),
    photoUrls: gallery(html),
    forSale: availableStatus(status) && priceCents != null && !soldStatus(status),
  };
}

function mapProduct(
  product: PassionsProduct,
  pageUrl: string,
  minPhotos: number,
): SourceItem | { skip: true; reason: string; title: string } {
  if (!product.forSale) return { skip: true, reason: 'not for sale', title: product.title };
  const decision = classifyCatalogueItem({
    title: product.title,
    text: product.text,
    productType: null,
    tags: [],
    vendor: product.brand,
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
    vendor: product.brand,
    productType: null,
    tags: [],
    sku: product.stockNo,
    photoCount: product.photoUrls.length,
    publishedAt: null,
    updatedAt: null,
  };
  return {
    externalId: `passions:${product.stockNo}`,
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

function mergePolicy(primary: RobotsPolicy, extra: RobotsPolicy | null): RobotsPolicy {
  if (!extra) return primary;
  const delays = [primary.crawlDelayMs, extra.crawlDelayMs].filter((value): value is number => value != null);
  return {
    crawlDelayMs: delays.length ? Math.max(...delays) : null,
    allows(url: URL) {
      return primary.allows(url) && extra.allows(url);
    },
  };
}

async function loadPolicy(
  fetchBody: (url: URL, accept: string) => Promise<TextResponse | null>,
  pause: (ms: number) => Promise<void>,
  take: () => Promise<boolean>,
): Promise<RobotsPolicy | 'budget'> {
  const root = await fetchRobots(new URL('/robots.txt', ORIGIN), fetchBody, pause);
  if (!root) throw new CatalogueRefused('Could not read robots.txt, so this catalogue was not read.');
  const primary = policyFromRobotsResponse(root.status, root.body);
  if (!(await take())) return 'budget';
  const nested = await fetchRobots(new URL(V2_ROBOTS_PATH, ORIGIN), fetchBody, pause);
  if (!nested || nested.status === 404 || nested.status === 410) return primary;
  return mergePolicy(primary, policyFromRobotsResponse(nested.status, nested.body));
}

function listUrl(page: number): URL {
  const url = new URL(LIST_PATH, ORIGIN);
  if (page > 1) url.searchParams.set('page', String(page - 1));
  return url;
}

function skipReason(card: PassionsCard): string | null {
  if (card.rolex) return 'rolex';
  if (soldStatus(card.status) || !card.available) return card.priceCents == null ? 'no price' : 'sold';
  return null;
}

export async function fetchPassionsItems(
  sourceUrl: string,
  limit: number,
  minPhotos = 0,
  io: PassionsIO = {},
): Promise<AdapterRead | null> {
  if (hostOf(sourceUrl) !== HOST) return null;
  const fetchBody = io.fetchText ?? fetchText;
  const pause = io.pause ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  const bootstrap = createPacer({
    crawlDelayMs: PAUSE_MS,
    floorMs: PAUSE_MS,
    budgetMs: io.budgetMs,
    pause,
  });
  const loaded = await loadPolicy(fetchBody, pause, bootstrap);
  if (loaded === 'budget') {
    return { items: [], skipped: [], recognized: true, complete: false, nextPage: Math.max(1, Math.floor(io.startPage ?? 1)) };
  }
  const policy = loaded;
  assertCrawlDelay(policy.crawlDelayMs);
  const take = createPacer({
    crawlDelayMs: Math.max(PAUSE_MS, policy.crawlDelayMs ?? 0),
    floorMs: PAUSE_MS,
    budgetMs: io.budgetMs,
    pause,
  });

  const start = Math.max(1, Math.floor(io.startPage ?? 1));
  const pageBudget = io.maxPages == null ? Number.POSITIVE_INFINITY : Math.max(1, Math.floor(io.maxPages));
  const read: AdapterRead = {
    items: [],
    skipped: [],
    unchangedUrlKeys: [],
    recognized: true,
    complete: false,
  };
  const known = io.known;
  let pagesRead = 0;

  for (let page = start; pagesRead < pageBudget; page += 1) {
    const listing = listUrl(page);
    if (!policy.allows(listing)) {
      throw new CatalogueRefused(`robots.txt does not allow ${listing.pathname}, so this catalogue was not read.`);
    }
    if (!(await take())) {
      read.nextPage = page;
      return read;
    }
    const response = await fetchBody(listing, 'text/html');
    if (!response || response.status < 200 || response.status >= 300) {
      read.nextPage = page;
      return read;
    }
    const cards = parsePassionsListing(response.body, listing.toString());
    if (!cards) {
      read.nextPage = page;
      return read;
    }
    if (cards.length === 0) {
      read.complete = true;
      return read;
    }
    pagesRead += 1;

    for (const card of cards) {
      const reason = skipReason(card);
      if (reason) {
        read.skipped.push({ sourceUrl: card.url, title: card.title, reason, meta: null });
        continue;
      }
      if (read.items.length >= limit) {
        read.nextPage = page;
        return read;
      }
      const detail = new URL(card.url);
      const key = productKey(detail.toString());
      if (known && (known.liveUrlKeys.has(key) || known.heldUrlKeys.has(key))) {
        read.unchangedUrlKeys!.push(key);
        continue;
      }
      if (detail.hostname.replace(/^www\./, '') !== HOST || !policy.allows(detail)) {
        throw new CatalogueRefused(`robots.txt does not allow ${detail.pathname}, so this catalogue was not read.`);
      }
      if (!(await take())) {
        read.nextPage = page;
        return read;
      }
      const productResponse = await fetchBody(detail, 'text/html');
      if (!productResponse || productResponse.status < 200 || productResponse.status >= 300) {
        read.skipped.push({
          sourceUrl: detail.toString(),
          title: card.title,
          reason: 'product page did not answer',
          meta: null,
        });
        continue;
      }
      const product = parsePassionsItem(productResponse.body, detail.toString());
      if (!product) {
        read.skipped.push({
          sourceUrl: detail.toString(),
          title: card.title,
          reason: 'no stock id',
          meta: null,
        });
        continue;
      }
      const mapped = mapProduct(product, detail.toString(), minPhotos);
      if ('skip' in mapped) {
        read.skipped.push({
          sourceUrl: detail.toString(),
          title: mapped.title,
          reason: mapped.reason,
          meta: null,
        });
        continue;
      }
      read.items.push(mapped);
    }

    const nextLink = new RegExp(`vintage-watches\\?page=${page}(?:[^0-9]|$)`).test(response.body);
    if (!nextLink) {
      read.complete = true;
      return read;
    }
  }

  read.nextPage = start + pagesRead;
  return read;
}
