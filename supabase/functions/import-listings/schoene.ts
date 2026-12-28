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

const HOST = 'schoenesammleruhren.de';
const ORIGIN = 'https://www.schoenesammleruhren.de';
const LIST_PATH = '/uhren';
const PAGE_PARAM = '6d2242b6_page';
const PAUSE_MS = 1_000;
const MAX_LIST_PAGES = 40;

export type SchoeneCard = {
  url: string;
  title: string;
};

export type SchoeneProduct = {
  id: string;
  title: string;
  brand: string | null;
  model: string | null;
  year: number | null;
  caseSizeMm: number | null;
  priceCents: number | null;
  currency: 'EUR' | null;
  text: string;
  photoUrls: string[];
  forSale: boolean;
};

export type SchoeneIO = {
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
  const url = new URL(LIST_PATH, ORIGIN);
  if (page > 1) url.searchParams.set(PAGE_PARAM, String(page));
  return url;
}

function euroCents(raw: string): number | null {
  const match = raw.replace(/\s+/g, ' ').match(/(\d{1,3}(?:\.\d{3})+|\d+)\s*,?-?\s*EUR/i);
  if (!match) return null;
  const euros = Number(match[1].replace(/\./g, ''));
  return Number.isFinite(euros) && euros > 0 ? euros * 100 : null;
}

function yearOf(raw: string): number | null {
  const match = raw.match(/\b((?:18|19|20)\d{2})\b/);
  return match ? Number(match[1]) : null;
}

function diameterMm(raw: string): number | null {
  const normalized = raw.replace(/(\d),(\d)/g, '$1.$2').replace(/(\d+(?:\.\d+)?)\s*m\b(?!m)/gi, '$1 mm');
  return caseMeasurementMm(normalized);
}

function specPairs(html: string): Map<string, string> {
  const labels = [...html.matchAll(/<div class="produktdetails[^"]*">([\s\S]*?)<\/div>/gi)].map((match) =>
    plain(match[1]).replace(/:$/, ''),
  );
  const values = [...html.matchAll(/<div class="produktdetails-uhr">([\s\S]*?)<\/div>/gi)].map((match) =>
    plain(match[1]),
  );
  const rows = new Map<string, string>();
  for (let index = 0; index < Math.min(labels.length, values.length); index += 1) {
    const label = labels[index];
    if (!label || rows.has(label)) continue;
    rows.set(label, values[index]);
  }
  return rows;
}

function gallery(html: string): string[] {
  const urls: string[] = [];
  const seen = new Set<string>();
  for (const match of html.matchAll(/<img\b[^>]*\bsrc="(https:\/\/cdn\.prod\.website-files\.com\/610ba176bb95c68d0754c7d9\/[^"]+)"/gi)) {
    const url = match[1];
    if (/-p-\d+\./i.test(url) || /Armband/i.test(url) || /placeholder/i.test(url)) continue;
    if (seen.has(url)) continue;
    seen.add(url);
    urls.push(url);
  }
  return urls;
}

function catalogueText(
  rows: Map<string, string>,
  year: number | null,
  size: number | null,
  description: string,
): string {
  const lines: string[] = [];
  if (year != null) lines.push(`Year: ${year}`);
  if (size != null) lines.push(`Case size: ${size}mm`);
  for (const label of ['Marke', 'Modell', 'Durchmesser', 'Gehäuse', 'Werk', 'Jahr', 'Zustand', 'Preis']) {
    const value = rows.get(label);
    if (value) lines.push(`${label}: ${value}`);
  }
  const movement = rows.get('Werk') ?? '';
  if (/\bquarz\b|\bquartz\b/i.test(movement)) {
    lines.push('Movement: quartz');
    lines.push('quartz');
  } else if (movement) {
    lines.push(`Movement: ${movement}`);
  }
  if (description) lines.push(description);
  return lines.join('\n');
}

export function parseSchoeneListing(html: string, pageUrl: string): SchoeneCard[] | null {
  if (!html.includes('/uhren/') && !html.includes('collection-item-7') && !html.includes('w-dyn-empty')) return null;
  const cards: SchoeneCard[] = [];
  const seen = new Set<string>();
  for (const match of html.matchAll(/href="(\/uhren\/[^"]+)"/gi)) {
    let url: string;
    try {
      const parsed = new URL(match[1], pageUrl);
      parsed.protocol = 'https:';
      parsed.host = 'www.schoenesammleruhren.de';
      url = parsed.toString();
    } catch {
      continue;
    }
    if (seen.has(url)) continue;
    seen.add(url);
    cards.push({ url, title: url });
  }
  return cards;
}

export function schoeneHasNext(html: string, page: number): boolean {
  return html.includes(`${PAGE_PARAM}=${page + 1}`);
}

export function parseSchoeneItem(html: string, pageUrl: string): SchoeneProduct | null {
  const rows = specPairs(html);
  if (rows.size === 0) return null;
  const brand = rows.get('Marke') || null;
  const model = rows.get('Modell') || null;
  const heading = plain(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? '');
  const title = [brand, heading || model].filter(Boolean).join(' ') || pageUrl;
  const id = html.match(/Uhren-ID:[\s\S]*?text-block-22">(\d+)/i)?.[1]
    ?? pageUrl.replace(/\/+$/, '').split('/').pop()
    ?? pageUrl;
  const year = yearOf(rows.get('Jahr') ?? '');
  const size = diameterMm(rows.get('Durchmesser') ?? '');
  const priceCents = euroCents(rows.get('Preis') ?? '');
  const description = plain(html.match(/<p class="beschreibungstext">([\s\S]*?)<\/p>/i)?.[1] ?? '');
  const inquiry = /jetzt\s+anfragen/i.test(html);
  return {
    id,
    title,
    brand,
    model,
    year,
    caseSizeMm: size,
    priceCents,
    currency: priceCents == null ? null : 'EUR',
    text: catalogueText(rows, year, size, description),
    photoUrls: gallery(html),
    forSale: priceCents != null && inquiry,
  };
}

function mapProduct(
  product: SchoeneProduct,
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
    productType: product.model,
    tags: [],
    sku: product.id,
    photoCount: product.photoUrls.length,
    publishedAt: null,
    updatedAt: null,
  };
  return {
    externalId: `schoene:${product.id}`,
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

export async function fetchSchoeneItems(
  sourceUrl: string,
  limit: number,
  minPhotos = 0,
  io: SchoeneIO = {},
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

  const cards: SchoeneCard[] = [];
  const seen = new Set<string>();
  for (let page = 1; page <= MAX_LIST_PAGES; page += 1) {
    const url = listUrl(page);
    const response = await load(url);
    if (response === 'budget') return unfinished(start);
    if (response === 'refused') {
      throw new CatalogueRefused(`robots.txt does not allow ${url.pathname}${url.search}, so this catalogue was not read.`);
    }
    if (!response || response.status < 200 || response.status >= 300) return unfinished(start);
    const parsed = parseSchoeneListing(response.body, url.toString());
    if (!parsed) return unfinished(start);
    if (parsed.length === 0) break;
    let fresh = 0;
    for (const card of parsed) {
      if (seen.has(card.url)) continue;
      seen.add(card.url);
      cards.push(card);
      fresh += 1;
    }
    if (fresh === 0) break;
    if (!schoeneHasNext(response.body, page)) break;
  }
  if (cards.length === 0) return { items: [], skipped: [], recognized: true, complete: false };

  const items: SourceItem[] = [];
  const skipped: AdapterRead['skipped'] = [];
  const unchangedUrlKeys: string[] = [];
  const slice = cards.slice(start - 1);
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
    const product = parseSchoeneItem(response.body, page.toString());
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
