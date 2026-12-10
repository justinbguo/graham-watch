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

const HOST = 'firekids.jp';
const ORIGIN = 'https://firekids.jp';
const PAUSE_MS = 1_000;
const PAGE_SIZE = 120;

export type EccubeCard = {
  url: string;
  productId: string;
  title: string;
  brand: string | null;
  priceYen: number | null;
  reserved: boolean;
  rolex: boolean;
  strap: boolean;
  pocket: boolean;
};

export type EccubeProduct = {
  productId: string;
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
};

export type EccubeIO = {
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
  const match = raw.match(/(?:JPY|[¥￥])\s*([0-9][0-9,]*)/i);
  if (!match) return null;
  const amount = Number(match[1].replace(/,/g, ''));
  return Number.isFinite(amount) && amount > 0 ? amount : null;
}

function rolexName(value: string): boolean {
  return /ロレックス|\brolex\b/i.test(value);
}

function strapName(value: string): boolean {
  if (/年製|Ref\.|Cal\.|自動巻き|手巻き|クォーツ|クオーツ|\bquartz\b/i.test(value)) return false;
  return /革ベルト|時計ベルト/.test(value);
}

export function eccubeYear(raw: string): { year: number | null; decade: boolean } {
  const text = raw.trim();
  const decade = text.match(/(\d{4})\s*年代/);
  if (decade) return { year: Number(decade[1]), decade: true };
  const year = text.match(/(\d{4})/);
  if (!year) return { year: null, decade: false };
  return { year: Number(year[1]), decade: false };
}

function titleYear(title: string): { year: number | null; decade: boolean } {
  const decade = title.match(/(\d{4})\s*年代/);
  const exact = title.match(/(\d{4})\s*年(?!代)/);
  if (decade && exact) {
    const decadeAt = decade.index ?? 0;
    const exactAt = exact.index ?? 0;
    if (exactAt <= decadeAt) return { year: Number(exact[1]), decade: false };
    return { year: Number(decade[1]), decade: true };
  }
  if (exact) return { year: Number(exact[1]), decade: false };
  if (decade) return { year: Number(decade[1]), decade: true };
  return { year: null, decade: false };
}

function productTitle(html: string): string {
  const heading = plain(
    html.match(/<h1\b[^>]*class="[^"]*\bec-headingTitle\b[^"]*"[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? '',
  );
  if (heading) return heading;
  for (const match of html.matchAll(/"name"\s*:\s*"([^"]*)"/g)) {
    const name = decodeHtml(match[1]).trim();
    if (name && name !== '選択してください') return name;
  }
  return '';
}

function widthMm(raw: string): number | null {
  const match = raw.replace(/㎜/g, 'mm').match(/(\d+(?:\.\d+)?)\s*mm/i);
  if (!match) return null;
  const width = Number(match[1]);
  return Number.isFinite(width) ? width : null;
}

export function eccubePhotoUrl(raw: string): string | null {
  const trimmed = raw.trim();
  const doubled = trimmed.match(/^https:\/\/firekids\.jp(https:\/\/.+)$/i);
  const url = doubled ? doubled[1] : trimmed;
  if (!url.startsWith('https://')) return null;
  return url;
}

function specRows(html: string): Map<string, string> {
  const rows = new Map<string, string>();
  for (const match of html.matchAll(/<tr>\s*<th>([^<]*)<\/th>\s*<td>([\s\S]*?)<\/td>/gi)) {
    const label = plain(match[1]);
    if (!label || rows.has(label)) continue;
    rows.set(label, plain(match[2]));
  }
  return rows;
}

function catalogueText(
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
  const movement = rows.get('ムーヴメント');
  if (movement) lines.push(`Movement: ${movement}`);
  if (movement && /クォーツ|クオーツ|\bquartz\b/i.test(movement)) lines.push('quartz');
  for (const [label, value] of rows) {
    if (value) lines.push(`${label}: ${value}`);
  }
  return lines.join('\n');
}

export function parseEccubeListing(html: string): { cards: EccubeCard[]; done: boolean } {
  const cards: EccubeCard[] = [];
  const seen = new Set<string>();
  for (const part of html.split('<li class="ec-shelfGrid__item">').slice(1)) {
    const href = part.match(/href="(https:\/\/firekids\.jp\/products\/detail\/(\d+))"/i);
    if (!href || seen.has(href[2])) continue;
    seen.add(href[2]);
    const title = plain(part.match(/class="name">([\s\S]*?)<\/p>/i)?.[1] ?? '');
    const brand = plain(part.match(/class="bland">([\s\S]*?)<\/p>/i)?.[1] ?? '') || null;
    const price = yenAmount(plain(part.match(/class="price02-default">([\s\S]*?)<\/p>/i)?.[1] ?? ''));
    const blob = `${brand ?? ''}\n${title}`;
    cards.push({
      url: href[1],
      productId: href[2],
      title,
      brand,
      priceYen: price,
      reserved: /<span[^>]*class="soldout"[^>]*>/.test(part),
      rolex: rolexName(blob),
      strap: strapName(blob),
      pocket: blob.includes('懐中時計'),
    });
  }
  return { cards, done: cards.length < PAGE_SIZE };
}

export function parseEccubeItem(html: string, pageUrl: string): EccubeProduct | null {
  const productId = pageUrl.match(/\/products\/detail\/(\d+)/)?.[1];
  const rows = specRows(html);
  const title = productTitle(html) || rows.get('問い合わせ商品ID') || '';
  if (!productId || !title) return null;
  const fromSpec = eccubeYear(rows.get('製造年') ?? '');
  const year = fromSpec.year != null ? fromSpec : titleYear(title);
  const width = widthMm(rows.get('ケースサイズ(横)') ?? '');
  const meta = html.match(/product:price:amount"\s+content="(\d+)"/i);
  const offer = html.match(/"price"\s*:\s*(\d+)/);
  const amount = meta ? Number(meta[1]) : offer ? Number(offer[1]) : null;
  const price = amount != null && Number.isFinite(amount) && amount > 0 ? amount : null;
  const photos: string[] = [];
  const seen = new Set<string>();
  for (const match of html.matchAll(/https:\/\/firekids\.jphttps:\/\/cdn\.firekids\.jp[^"\\\s]+|https:\/\/cdn\.firekids\.jp\/products\/[^"\\\s]+/gi)) {
    const url = eccubePhotoUrl(match[0]);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    photos.push(url);
  }
  const reserved = /<span[^>]*class="soldout"[^>]*>/.test(html);
  const cart = /<button\b[^>]*class="[^"]*\badd-cart\b[^"]*"[^>]*>/i.test(html);
  return {
    productId,
    title: decodeHtml(title),
    brand: null,
    year: year.year,
    decade: year.decade,
    caseSizeMm: width,
    priceCents: price == null ? null : price * 100,
    currency: price == null ? null : 'JPY',
    text: catalogueText(rows, year, width),
    photoUrls: photos,
    forSale: cart && !reserved && price != null,
  };
}

function listUrl(page: number): URL {
  const url = new URL('/products/list', ORIGIN);
  url.searchParams.append('status[]', '1');
  url.searchParams.set('orderby', '2');
  url.searchParams.set('disp_number', String(PAGE_SIZE));
  url.searchParams.set('pageno', String(page));
  return url;
}

function cardItem(card: EccubeCard, reason: 'strap' | 'not_a_watch'): SourceItem {
  const meta: ItemMeta = {
    vendor: card.brand,
    productType: reason === 'strap' ? 'strap' : 'pocket watch',
    tags: [],
    sku: card.productId,
    photoCount: 0,
    publishedAt: null,
    updatedAt: null,
  };
  return {
    externalId: `eccube:${card.productId}`,
    title: card.title,
    text: card.title,
    sourceUrl: card.url,
    photoUrls: [],
    priceCents: card.priceYen == null ? null : card.priceYen * 100,
    currency: card.priceYen == null ? null : 'JPY',
    available: true,
    holdReason: reason,
    meta,
  };
}

function mapProduct(product: EccubeProduct, pageUrl: string, minPhotos: number): SourceItem | { skip: true; reason: string } {
  if (!product.forSale) return { skip: true, reason: 'not for sale' };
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
    sku: product.productId,
    photoCount: product.photoUrls.length,
    publishedAt: null,
    updatedAt: null,
  };
  return {
    externalId: `eccube:${product.productId}`,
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

export async function fetchEccubeItems(
  sourceUrl: string,
  limit: number,
  minPhotos = 0,
  io: EccubeIO = {},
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
    return (await fetchBody(url, url.pathname === '/robots.txt' ? 'text/plain' : 'text/html')) ?? null;
  };

  const candidates: EccubeCard[] = [];
  const held: EccubeCard[] = [];
  const skipped: AdapterRead['skipped'] = [];
  for (let page = 1; page <= 40; page += 1) {
    const url = listUrl(page);
    const response = await load(url);
    if (response === 'budget') return unfinished(start);
    if (response === 'refused') {
      throw new CatalogueRefused(`robots.txt does not allow ${url.pathname}, so this catalogue was not read.`);
    }
    if (!response || response.status < 200 || response.status >= 300) return unfinished(start);
    const parsed = parseEccubeListing(response.body);
    for (const card of parsed.cards) {
      if (card.reserved) {
        if (start === 1) skipped.push({ sourceUrl: card.url, title: card.title || card.url, reason: 'reserved', meta: null });
        continue;
      }
      if (card.rolex) {
        if (start === 1) skipped.push({ sourceUrl: card.url, title: card.title || card.url, reason: 'rolex', meta: null });
        continue;
      }
      if (card.strap || card.pocket) {
        held.push(card);
        continue;
      }
      candidates.push(card);
    }
    if (parsed.done) break;
  }

  const queue = [...held, ...candidates];
  const items: SourceItem[] = [];
  const slice = queue.slice(start - 1);
  const known = io.known;
  let opened = 0;
  const cap = readAll ? limit : Math.max(1, Math.floor(io.maxPages ?? limit));
  for (let index = 0; index < slice.length; index += 1) {
    const nextPage = start + index;
    if (items.length >= limit || (!readAll && opened >= cap)) return unfinished(nextPage, items, skipped);
    const card = slice[index];
    const extId = `eccube:${card.productId}`;
    if (known && (known.liveExternalIds.has(extId) || known.heldExternalIds.has(extId))) {
      unchangedExternalIds.push(extId);
      continue;
    }
    if (card.strap || card.pocket) {
      items.push(cardItem(card, card.strap ? 'strap' : 'not_a_watch'));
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
    const product = parseEccubeItem(response.body, page.toString());
    if (!product) return unfinished(nextPage, items, skipped);
    const mapped = mapProduct(product, page.toString(), minPhotos);
    if ('skip' in mapped) {
      skipped.push({ sourceUrl: page.toString(), title: product.title, reason: mapped.reason, meta: null });
      continue;
    }
    items.push(mapped);
  }

  return { items, skipped, unchangedExternalIds, recognized: true, complete: true };
}
