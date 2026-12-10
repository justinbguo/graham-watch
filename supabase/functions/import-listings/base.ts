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

const HOST = 'shop.jwatchman.com';
const ORIGIN = 'https://shop.jwatchman.com';
const PAUSE_MS = 1_000;
const PLACEHOLDER_YEN = new Set([77_777_777, 88_888_888]);

export type BaseKind = 'watch' | 'accessory' | 'clock' | 'archive' | 'hold' | 'rolex' | 'pocket' | 'other';

export type BaseCard = {
  url: string;
  itemId: string;
  title: string;
  kind: BaseKind;
  sold: boolean;
  priceYen: number | null;
};

export type BaseProduct = {
  itemId: string;
  title: string;
  kind: BaseKind;
  year: number | null;
  decade: boolean;
  caseSizeMm: number | null;
  priceCents: number | null;
  currency: 'JPY' | null;
  text: string;
  photoUrls: string[];
  forSale: boolean;
};

export type BaseIO = {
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
  const match = raw.match(/JPY\s*([0-9][0-9,]*)/i) ?? raw.match(/[¥￥]\s*([0-9][0-9,]*)/);
  if (!match) return null;
  const amount = Number(match[1].replace(/,/g, ''));
  if (!Number.isFinite(amount) || amount <= 0 || PLACEHOLDER_YEN.has(amount)) return null;
  return amount;
}

export function baseKind(title: string): BaseKind {
  if (/ロレックス|\brolex\b/i.test(title)) return 'rolex';
  if (title.includes('【金属ブレスレット】') || title.includes('【革ベルト】')) return 'accessory';
  if (title.includes('【置時計】')) return 'clock';
  if (title.includes('【アーカイヴ')) return 'archive';
  if (title.includes('【HOLD】')) return 'hold';
  if (title.includes('懐中時計')) return 'pocket';
  if (title.includes('【腕時計】')) return 'watch';
  return 'other';
}

export function baseYear(title: string): { year: number | null; decade: boolean } {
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

function caseWidth(text: string): number | null {
  const norm = text.replace(/㎜/g, 'mm').replace(/ｍｍ/g, 'mm');
  const match = norm.match(/横\s*[:：×x]?\s*(\d+(?:\.\d+)?)\s*mm/i);
  if (!match) return null;
  const width = Number(match[1]);
  return Number.isFinite(width) ? width : null;
}

function photoUrls(html: string): string[] {
  const urls: string[] = [];
  const seen = new Set<string>();
  for (const match of html.matchAll(
    /https:\/\/baseec-img-mng\.akamaized\.net\/images\/item\/origin\/[a-f0-9]+\.jpg/gi,
  )) {
    const url = `${match[0]}?imformat=generic&q=90&im=Resize,width=1200,type=normal`;
    if (seen.has(url)) continue;
    seen.add(url);
    urls.push(url);
  }
  return urls;
}

function addToCart(html: string): boolean {
  const button = html.match(/<button\b[^>]*purchaseButton__btn--addToCart[^>]*>[\s\S]*?<\/button>/i);
  if (!button) return false;
  if (/\bdisabled\b/i.test(button[0])) return false;
  if (/sold\s*out/i.test(button[0])) return false;
  return true;
}

function catalogueText(
  description: string,
  year: { year: number | null; decade: boolean },
  width: number | null,
  movement: string | null,
): string {
  const lines: string[] = [];
  if (width != null) lines.push(`Case size: ${width}mm`);
  if (year.year != null) {
    lines.push(`Year: ${year.year}`);
    if (year.decade) lines.push(`${year.year}s`);
  }
  if (movement) lines.push(`Movement: ${movement}`);
  if (movement && /クォーツ|クオーツ|\bquartz\b/i.test(movement)) lines.push('quartz');
  if (description) lines.push(description);
  return lines.join('\n');
}

export function parseBaseListing(html: string): BaseCard[] {
  const cards: BaseCard[] = [];
  const seen = new Set<string>();
  for (const part of html.split('<div class="item part">').slice(1)) {
    const href = part.match(/href="(https:\/\/shop\.jwatchman\.com\/items\/(\d+))"/i);
    if (!href || seen.has(href[2])) continue;
    seen.add(href[2]);
    const title = plain(part.match(/<h2>([\s\S]*?)<\/h2>/i)?.[1] ?? '');
    const price = yenAmount(plain(part.match(/itemPrice">([\s\S]*?)<\/li>/i)?.[1] ?? ''));
    cards.push({
      url: href[1],
      itemId: href[2],
      title,
      kind: baseKind(title),
      sold: /soldout_cover|>\s*SOLD(?:\s*OUT)?\s*</i.test(part),
      priceYen: price,
    });
  }
  return cards;
}

export function parseBaseItem(html: string, pageUrl: string): BaseProduct | null {
  const itemId = pageUrl.match(/\/items\/(\d+)/)?.[1];
  const title = plain(html.match(/<title>([\s\S]*?)<\/title>/i)?.[1]?.replace(/\s*\|\s*Jwatchman\s*$/i, '') ?? '');
  if (!itemId || !title) return null;
  const description = plain(html.match(/<div class="itemDescription"[^>]*>([\s\S]*?)<\/div>/i)?.[1] ?? '');
  const year = baseYear(`${title}\n${description}`);
  const width = caseWidth(description);
  const movement = description.match(/駆動方法\s*[:：]\s*([^。\n]+)/)?.[1]?.trim() ?? null;
  const meta = html.match(/product:price:amount"\s+content="(\d+)"/i);
  const metaYen = meta ? Number(meta[1]) : null;
  const amount =
    metaYen != null && Number.isFinite(metaYen) && metaYen > 0 && !PLACEHOLDER_YEN.has(metaYen)
      ? metaYen
      : yenAmount(html);
  const kind = baseKind(title);
  const forSale = kind === 'watch' && addToCart(html) && amount != null;
  return {
    itemId,
    title,
    kind,
    year: year.year,
    decade: year.decade,
    caseSizeMm: width,
    priceCents: amount == null ? null : amount * 100,
    currency: amount == null ? null : 'JPY',
    text: catalogueText(description, year, width, movement),
    photoUrls: photoUrls(html),
    forSale,
  };
}

function skipReason(card: BaseCard): string | null {
  if (card.kind === 'rolex') return 'rolex';
  if (card.kind === 'archive') return 'archive';
  if (card.kind === 'hold') return 'hold';
  if (card.kind === 'accessory' || card.kind === 'clock' || card.kind === 'pocket') return null;
  if (card.sold) return 'sold';
  if (card.kind === 'other') return 'not a wristwatch';
  if (card.priceYen == null) return 'no price';
  return null;
}

function heldItem(card: BaseCard, reason: 'accessory' | 'clock' | 'not_a_watch'): SourceItem {
  const meta: ItemMeta = {
    vendor: null,
    productType: reason === 'not_a_watch' ? 'pocket watch' : reason,
    tags: [],
    sku: card.itemId,
    photoCount: 0,
    publishedAt: null,
    updatedAt: null,
  };
  return {
    externalId: `base:${card.itemId}`,
    title: card.title,
    text: card.title,
    sourceUrl: card.url,
    photoUrls: [],
    priceCents: card.priceYen == null ? null : card.priceYen * 100,
    currency: card.priceYen == null ? null : 'JPY',
    available: !card.sold,
    holdReason: reason,
    meta,
  };
}

function mapProduct(product: BaseProduct, pageUrl: string, minPhotos: number): SourceItem | { skip: true; reason: string } {
  if (!product.forSale) return { skip: true, reason: 'not for sale' };
  const decision = classifyCatalogueItem({
    title: product.title,
    text: product.text,
    productType: null,
    tags: [],
    vendor: null,
    sourceUrl: pageUrl,
  });
  if (decision.decision !== 'hold' && product.photoUrls.length < minPhotos) {
    return { skip: true, reason: `${product.photoUrls.length} photograph(s)` };
  }
  const meta: ItemMeta = {
    vendor: null,
    productType: null,
    tags: [],
    sku: product.itemId,
    photoCount: product.photoUrls.length,
    publishedAt: null,
    updatedAt: null,
  };
  return {
    externalId: `base:${product.itemId}`,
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

export async function fetchBaseItems(
  sourceUrl: string,
  limit: number,
  minPhotos = 0,
  io: BaseIO = {},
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

  const candidates: BaseCard[] = [];
  const skipped: AdapterRead['skipped'] = [];
  const seenPages = new Set<string>();
  const seenItems = new Set<string>();
  let quiet = 0;
  let listingComplete = true;
  for (let page = 1; page <= 40; page += 1) {
    const listUrl = new URL(`/?page=${page}`, ORIGIN);
    const response = await load(listUrl);
    if (response === 'refused') {
      throw new CatalogueRefused(`robots.txt does not allow ${listUrl.pathname}, so this catalogue was not read.`);
    }
    if (response === 'budget' || !response || response.status < 200 || response.status >= 300) {
      listingComplete = false;
      break;
    }
    const cards = parseBaseListing(response.body);
    if (cards.length === 0) break;
    const signature = cards.map((card) => card.itemId).join(',');
    if (seenPages.has(signature)) break;
    seenPages.add(signature);
    const liveWatches = cards.filter((card) => card.kind === 'watch' && !card.sold && card.priceYen != null);
    quiet = liveWatches.length === 0 ? quiet + 1 : 0;
    for (const card of cards) {
      if (seenItems.has(card.itemId)) continue;
      seenItems.add(card.itemId);
      const reason = skipReason(card);
      if (reason) {
        if (start === 1) {
          skipped.push({ sourceUrl: card.url, title: card.title || card.url, reason, meta: null });
        }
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
    const extId = `base:${card.itemId}`;
    if (known && (known.liveExternalIds.has(extId) || known.heldExternalIds.has(extId))) {
      unchangedExternalIds.push(extId);
      continue;
    }
    if (card.kind === 'accessory' || card.kind === 'clock' || card.kind === 'pocket') {
      items.push(heldItem(card, card.kind === 'pocket' ? 'not_a_watch' : card.kind));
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
    const product = parseBaseItem(response.body, page.toString());
    if (!product) return unfinished(nextPage, items, skipped);
    const mapped = mapProduct(product, page.toString(), minPhotos);
    if ('skip' in mapped) {
      skipped.push({ sourceUrl: page.toString(), title: product.title, reason: mapped.reason, meta: null });
      continue;
    }
    items.push(mapped);
  }

  if (!listingComplete) return unfinished(start + slice.length, items, skipped);
  return { items, skipped, unchangedExternalIds, recognized: true, complete: true };
}
