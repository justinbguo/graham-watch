import { caseMeasurementMm } from './caseWidth.ts';
import { classifyCatalogueItem } from './nonwatch.ts';
import {
  assertCrawlDelay,
  CatalogueRefused,
  createPacer,
  fetchRobots,
  policyFromRobotsResponse,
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

const HOST = 'uhreneder.de';
const ORIGIN = 'https://www.uhreneder.de';
const LIST_PATH = '/en/watches/ue-wristwatches.php';
const PAUSE_MS = 1_000;

export type EderCard = {
  url: string;
  title: string;
  yearLine: string;
  sizeLine: string;
  priceEuros: number | null;
  status: 'sale' | 'sold' | 'hold' | 'unpriced';
  rolex: boolean;
};

export type EderProduct = {
  nr: string;
  title: string;
  brand: string | null;
  year: number | null;
  decade: boolean;
  caseSizeMm: number | null;
  priceCents: number | null;
  currency: 'EUR' | null;
  text: string;
  photoUrls: string[];
  forSale: boolean;
  repaintedDial: boolean;
};

export type EderIO = {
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

export function ederYear(raw: string): { year: number | null; decade: boolean } {
  const text = raw.replace(/\s+/g, ' ').trim();
  const decade = text.match(/\b(\d{2})\s*'s\b/i);
  if (decade) return { year: 1900 + Number(decade[1]), decade: true };
  const specific = text.match(/((?:17|18|19|20)\d{2})\b/);
  if (specific) return { year: Number(specific[1]), decade: false };
  const short = text.match(/\b([2-9]0)\b/);
  if (short) return { year: 1900 + Number(short[1]), decade: true };
  return { year: null, decade: false };
}

function euroAmount(raw: string): number | null {
  const match = raw.match(/(\d{1,3}(?:[ .]\d{3})+|\d+)\s*\.-/);
  if (!match) return null;
  const euros = Number(match[1].replace(/[ .]/g, ''));
  return Number.isFinite(euros) && euros > 0 ? euros : null;
}

function listStatus(priceText: string): EderCard['status'] {
  if (/on\s*hold/i.test(priceText)) return 'hold';
  if (/\bsold\b/i.test(priceText)) return 'sold';
  if (euroAmount(priceText) != null) return 'sale';
  return 'unpriced';
}

function rolexName(title: string, url: string): boolean {
  return /\brolex\b/i.test(title) || /\/vintage-rolex\//i.test(url);
}

function cardLines(block: string): string[] {
  const text = block.match(/class="uhrItemText">([\s\S]*?)<\/div>/i)?.[1] ?? '';
  return text
    .split(/<br\s*\/?>/i)
    .map((line) => plain(line))
    .filter((line) => line.length > 0);
}

export function parseEderListing(html: string, pageUrl: string): EderCard[] | null {
  if (!html.includes('resultList')) return null;
  const cards: EderCard[] = [];
  const seen = new Set<string>();
  for (const match of html.matchAll(/<li class="resultItem">([\s\S]*?)<\/li>/gi)) {
    const block = match[1];
    const href = block.match(/<a\b[^>]*href="([^"]+)"/i)?.[1];
    if (!href) continue;
    let url: string;
    try {
      url = new URL(href, pageUrl).toString();
    } catch {
      continue;
    }
    if (seen.has(url)) continue;
    seen.add(url);
    const priceText = plain(block.match(/class="uhrItemPreis">([\s\S]*?)<\/span>/i)?.[1] ?? '');
    const lines = cardLines(block).filter((line) => line !== priceText);
    const yearLine = lines.find((line) => ederYear(line).year != null) ?? '';
    const sizeLine = lines.find((line) => /mm/i.test(line)) ?? '';
    const title = lines.find((line) => line !== yearLine && line !== sizeLine) ?? lines[0] ?? url;
    cards.push({
      url,
      title,
      yearLine,
      sizeLine,
      priceEuros: euroAmount(priceText),
      status: listStatus(priceText),
      rolex: rolexName(title, url),
    });
  }
  return cards;
}

function specRows(html: string): Map<string, string> {
  const rows = new Map<string, string>();
  const table = html.match(/<table class="detailTab">([\s\S]*?)<\/table>/i)?.[1] ?? '';
  for (const match of table.matchAll(/<tr[^>]*>\s*<td>([^<]*)<\/td>\s*<td[^>]*>([\s\S]*?)<\/td>\s*<\/tr>/gi)) {
    const label = plain(match[1]).replace(/:$/, '');
    if (!label || rows.has(label)) continue;
    rows.set(label, plain(match[2]));
  }
  return rows;
}

function descriptionRows(html: string): Map<string, string> {
  const rows = new Map<string, string>();
  const details = html.match(/id="details">([\s\S]*?)<table class="detNotenTab"/i)?.[1] ?? '';
  for (const match of details.matchAll(/<tr[^>]*>\s*<td>([^<]*)<\/td>\s*<td[^>]*>([\s\S]*?)<\/td>\s*<\/tr>/gi)) {
    const label = plain(match[1]).replace(/:$/, '');
    if (!label || rows.has(label)) continue;
    rows.set(label, plain(match[2]));
  }
  return rows;
}

function dialGrade(html: string): string | null {
  const cell = html.match(/class="uhrZustand">([\s\S]*?)<\/td>/i)?.[1] ?? '';
  return plain(cell).match(/\bDial:\s*(\d+)/i)?.[1] ?? null;
}

function sizeLabel(raw: string): { label: string; mm: number } | null {
  const normalized = raw.replace(/(\d),(\d)/g, '$1.$2');
  const mm = caseMeasurementMm(normalized);
  if (mm == null) return null;
  const pair = normalized.match(/(\d+(?:\.\d+)?)\s*(?:mm)?\s*[x×]\s*(\d+(?:\.\d+)?)\s*mm/i);
  const label = pair ? `Case size: ${pair[1]}x${pair[2]}mm` : `Case size: ${mm}mm`;
  return { label, mm };
}

function gallery(html: string, pageUrl: string): string[] {
  const base = html.match(/<base\b[^>]*href="([^"]+)"/i)?.[1];
  const root = base ?? pageUrl;
  const urls: string[] = [];
  const seen = new Set<string>();
  for (const tag of html.matchAll(/<a\b[^>]*>/gi)) {
    const open = tag[0];
    if (!/\bdetailThumb\b/.test(open)) continue;
    const href = open.match(/\bhref="([^"]+)"/i)?.[1];
    if (!href || !/ue-ue-galerie/i.test(href)) continue;
    let absolute: URL;
    try {
      absolute = new URL(href, root);
    } catch {
      continue;
    }
    if (absolute.protocol !== 'http:' && absolute.protocol !== 'https:') continue;
    absolute.protocol = 'https:';
    absolute.hash = '';
    const key = absolute.toString();
    if (seen.has(key)) continue;
    seen.add(key);
    urls.push(key);
  }
  return urls;
}

function priceCell(html: string): string {
  return plain(html.match(/id="detailTabPriceRow">([\s\S]*?)<\/tr>/i)?.[1] ?? '');
}

function catalogueText(
  rows: Map<string, string>,
  description: Map<string, string>,
  year: { year: number | null; decade: boolean },
  size: { label: string; mm: number } | null,
  condition: string,
  repainted: boolean,
  quartz: boolean,
): string {
  const lines: string[] = [];
  if (year.year != null) {
    lines.push(`Year: ${year.year}`);
    if (year.decade) lines.push(`${year.year}s`);
  }
  if (size) lines.push(size.label);
  for (const label of ['Item No.', 'Signature', 'Produced', 'Mov. No.']) {
    const value = rows.get(label);
    if (value) lines.push(`${label}: ${value}`);
  }
  for (const label of ['Material', 'Mechanics', 'Specials']) {
    const value = description.get(label);
    if (value) lines.push(`${label}: ${value}`);
  }
  if (condition) lines.push(`Condition: ${condition}`);
  if (repainted) lines.push('repainted dial');
  if (quartz) {
    lines.push('Movement: quartz');
    lines.push('quartz');
  }
  return lines.join('\n');
}

export function parseEderItem(html: string, pageUrl: string): EderProduct | null {
  const nr = html.match(/ue-watch-order\.php\?nr=(\d+)/i)?.[1];
  if (!nr) return null;
  const rows = specRows(html);
  const description = descriptionRows(html);
  const title = plain(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? '') || rows.get('Signature') || pageUrl;
  const brand = rows.get('Signature') ?? null;
  const year = ederYear(rows.get('Produced') ?? '');
  const size = sizeLabel(rows.get('Size') ?? '');
  const priceText = priceCell(html);
  const euros = euroAmount(priceText);
  const heldBack = /on\s*hold/i.test(priceText) || (/\bsold\b/i.test(priceText) && euros == null);
  const grade = dialGrade(html);
  const repainted = grade === '2';
  const condition = plain(html.match(/class="uhrZustand">([\s\S]*?)<\/td>/i)?.[1] ?? '');
  const movement = `${rows.get('Mov. No.') ?? ''}\n${description.get('Mechanics') ?? ''}`;
  const quartz = /\bquartz\b/i.test(movement);
  return {
    nr,
    title,
    brand,
    year: year.year,
    decade: year.decade,
    caseSizeMm: size?.mm ?? null,
    priceCents: euros == null ? null : euros * 100,
    currency: euros == null ? null : 'EUR',
    text: catalogueText(rows, description, year, size, condition, repainted, quartz),
    photoUrls: gallery(html, pageUrl),
    forSale: euros != null && !heldBack,
    repaintedDial: repainted,
  };
}

function mapProduct(
  product: EderProduct,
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
    sku: product.nr,
    photoCount: product.photoUrls.length,
    publishedAt: null,
    updatedAt: null,
  };
  return {
    externalId: `uhreneder:${product.nr}`,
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

function skipReason(card: EderCard): string | null {
  if (card.rolex) return 'rolex';
  if (card.status === 'sold') return 'sold';
  if (card.status === 'hold') return 'on hold';
  if (card.status === 'unpriced') return 'no price';
  return null;
}

export async function fetchEderItems(
  sourceUrl: string,
  limit: number,
  minPhotos = 0,
  io: EderIO = {},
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
  const listUrl = new URL(LIST_PATH, ORIGIN);
  if (!policy.allows(listUrl)) {
    throw new CatalogueRefused(`robots.txt does not allow ${listUrl.pathname}, so this catalogue was not read.`);
  }
  if (!(await take())) {
    return { items: [], skipped: [], recognized: true, complete: false };
  }
  const list = await fetchBody(listUrl, 'text/html');
  if (!list || list.status < 200 || list.status >= 300) {
    return { items: [], skipped: [], recognized: true, complete: false };
  }
  const cards = parseEderListing(list.body, listUrl.toString());
  if (!cards) return { items: [], skipped: [], recognized: true, complete: false };

  const fetchable = cards.filter((card) => skipReason(card) == null);
  const start = Math.max(1, Math.floor(io.startPage ?? 1));
  const batch = io.maxPages == null ? fetchable.length : Math.max(1, Math.floor(io.maxPages));
  const slice = fetchable.slice(start - 1, start - 1 + batch);
  const read: AdapterRead = {
    items: [],
    skipped: [],
    unchangedUrlKeys: [],
    recognized: true,
    complete: start - 1 + slice.length >= fetchable.length,
  };
  if (start === 1) {
    for (const card of cards) {
      const reason = skipReason(card);
      if (!reason) continue;
      read.skipped.push({ sourceUrl: card.url, title: card.title, reason, meta: null });
    }
  }

  const known = io.known;
  for (let index = 0; index < slice.length; index += 1) {
    if (read.items.length >= limit) {
      read.complete = false;
      read.nextPage = start + index;
      return read;
    }
    const card = slice[index];
    const page = new URL(card.url);
    const key = productKey(page.toString());
    if (known && (known.liveUrlKeys.has(key) || known.heldUrlKeys.has(key))) {
      read.unchangedUrlKeys!.push(key);
      continue;
    }
    if (page.hostname.replace(/^www\./, '') !== HOST || !policy.allows(page)) {
      throw new CatalogueRefused(`robots.txt does not allow ${page.pathname}, so this catalogue was not read.`);
    }
    if (!(await take())) {
      read.complete = false;
      read.nextPage = start + index;
      return read;
    }
    const response = await fetchBody(page, 'text/html');
    if (!response || response.status < 200 || response.status >= 300) {
      read.skipped.push({
        sourceUrl: page.toString(),
        title: card.title,
        reason: 'product page did not answer',
        meta: null,
      });
      continue;
    }
    const product = parseEderItem(response.body, page.toString());
    if (!product) {
      read.skipped.push({
        sourceUrl: page.toString(),
        title: card.title,
        reason: 'no stock id',
        meta: null,
      });
      continue;
    }
    const mapped = mapProduct(product, page.toString(), minPhotos);
    if ('skip' in mapped) {
      read.skipped.push({
        sourceUrl: page.toString(),
        title: mapped.title,
        reason: mapped.reason,
        meta: null,
      });
      continue;
    }
    read.items.push(mapped);
  }

  if (start - 1 + slice.length < fetchable.length && read.nextPage == null) {
    read.nextPage = start + slice.length;
    read.complete = false;
  }
  return read;
}
