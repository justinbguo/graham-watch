import { classifyCatalogueItem } from './nonwatch.ts';
import { headersForHost } from '../_shared/outbound.mjs';
import { TIMEOUT } from '../_shared/timeouts.ts';
import {
  assertCrawlDelay,
  CatalogueRefused,
  createPacer,
  policyFromRobotsResponse,
  fetchRobots,
} from './robots.ts';
import {
  productKey,
  USER_AGENT,
  type AdapterRead,
  type ItemMeta,
  type KnownCatalog,
  type SourceItem,
  type TextResponse,
} from './source.ts';

const PAUSE_MS = 1_000;
const HOST = 'select-watch.tokyo';

export type SelectIO = {
  fetchText?: (url: URL, accept: string) => Promise<TextResponse | null>;
  pause?: (ms: number) => Promise<void>;
  startPage?: number;
  maxPages?: number;
  budgetMs?: number;
  known?: KnownCatalog;
};

type Card = {
  href: string;
  classes: string[];
  lines: string[];
  sold: boolean;
};

type YearRead = { year: number | null; decade: boolean };

function stripComments(html: string): string {
  return html.replace(/<!--[\s\S]*?-->/g, '');
}

function decodeEntities(value: string): string {
  return value
    .replace(/&#(\d+);?/g, (raw, digits: string) => {
      const code = Number(digits);
      return code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : raw;
    })
    .replace(/&yen;/gi, '¥')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
}

function plain(value: string): string {
  return decodeEntities(value.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function yearLine(line: string): boolean {
  return (
    /^\d{4}\s*年代/.test(line) ||
    /^\d{4}\s*年/.test(line) ||
    /^\d{4}\s*'?s$/i.test(line) ||
    /^[・.]+$/.test(line)
  );
}

function priceLine(line: string): boolean {
  return /[¥￥]/.test(line) || /税込/.test(line);
}

export function selectYear(raw: string | null | undefined): YearRead {
  const text = (raw ?? '').trim();
  if (!text || /^[・.\s]+$/.test(text)) return { year: null, decade: false };
  const decade = text.match(/(\d{4})\s*年代/) ?? text.match(/(\d{4})\s*'?s\b/i);
  if (decade) return { year: Number(decade[1]), decade: true };
  const specific = text.match(/(\d{4})\s*年(?!代)/);
  if (specific) return { year: Number(specific[1]), decade: false };
  return { year: null, decade: false };
}

export function selectYen(html: string): number | null {
  const stripped = stripComments(html);
  const block = stripped.match(/<div class="price">([\s\S]*?)<\/div>/i);
  const source = decodeEntities(block ? block[1] : '');
  const match = source.match(/[¥￥]\s*(\d{1,3}(?:,\d{3})+|\d+)/);
  if (!match) return null;
  const yen = Number(match[1].replace(/,/g, ''));
  return Number.isFinite(yen) && yen > 0 ? yen : null;
}

function nameLines(body: string): string[] {
  const name = body.match(/<div class="prd_name">[\s\S]*?<p>([\s\S]*?)<\/p>/i);
  if (!name) return [];
  return name[1]
    .split(/<br\s*\/?>/i)
    .map((line) => plain(line))
    .filter((line) => line.length > 0);
}

function cardsFromHome(html: string): Card[] | null {
  if (!html.includes('prd_box')) return null;
  const stripped = stripComments(html);
  const cards: Card[] = [];
  const pattern = /<div class="prd_box([^"]*)"[^>]*>[\s\S]*?<a href="(p\d+\.html)">([\s\S]*?)<\/a>/g;
  for (const match of stripped.matchAll(pattern)) {
    const body = match[3];
    cards.push({
      href: match[2],
      classes: match[1].trim().split(/\s+/).filter(Boolean),
      lines: nameLines(body),
      sold: /Sold\s*Out/i.test(body),
    });
  }
  return cards;
}

function excluded(card: Card): boolean {
  return card.classes.includes('rolex') || card.classes.includes('airking');
}

function cardTitle(card: Card): string {
  return card.lines.filter((line) => !yearLine(line) && !priceLine(line)).join(' ');
}

function specRows(html: string): Map<string, string> {
  const rows = new Map<string, string>();
  const stripped = stripComments(html);
  const pattern = /<tr>\s*<td>([^<]*)<\/td>\s*<td>([\s\S]*?)<\/td>\s*<\/tr>/gi;
  for (const match of stripped.matchAll(pattern)) {
    rows.set(plain(match[1]), plain(match[2]));
  }
  return rows;
}

function descriptionOf(html: string): string {
  const stripped = stripComments(html);
  const match = stripped.match(/<th[^>]*colspan="2"[^>]*>\s*<p>([\s\S]*?)<\/p>/i);
  return match ? plain(match[1]) : '';
}

function saysQuartz(value: string): boolean {
  return /クォーツ|クオーツ|\bquartz\b/i.test(value);
}

function catalogueText(rows: Map<string, string>, description: string, year: YearRead, quartz: boolean): string {
  const lines: string[] = [];
  if (description) lines.push(description);
  for (const label of ['Brand', 'Model', 'Reference', 'Material', 'Size', 'Caliber', 'Band Size', 'Stock No.']) {
    const value = rows.get(label);
    if (value) lines.push(`${label}: ${value}`);
  }
  if (year.year != null) {
    lines.push(`Year: ${year.year}`);
    if (year.decade) lines.push(`${year.year}s`);
  }
  if (quartz) lines.push('quartz');
  return lines.join('\n');
}

function stockToken(raw: string | undefined): string | null {
  const token = (raw ?? '').replace(/^#/, '').trim();
  if (!token || /^[・.]+$/.test(token)) return null;
  return token.toLowerCase();
}

function gallery(html: string, pageUrl: string): string[] {
  const urls: string[] = [];
  const seen = new Set<string>();
  for (const match of html.matchAll(/(?:src|href)="(images\/products\/\d+\/\d+\.jpg)"/gi)) {
    const absolute = new URL(match[1], pageUrl).toString();
    if (seen.has(absolute)) continue;
    seen.add(absolute);
    urls.push(absolute);
  }
  return urls;
}

function detailForSale(html: string): boolean {
  const stripped = stripComments(html);
  if (/class="soldout"/i.test(stripped)) return false;
  if (/Sold\s*Out/i.test(stripped)) return false;
  return true;
}

function mapDetail(html: string, pageUrl: string, card: Card, minPhotos: number): SourceItem | { skip: true; reason: string; title: string } {
  const rows = specRows(html);
  const year = selectYear(rows.get('Year'));
  const title = cardTitle(card) || rows.get('Brand') || pageUrl;
  const quartz = saysQuartz(`${title}\n${rows.get('Model') ?? ''}\n${rows.get('Caliber') ?? ''}`);
  const text = catalogueText(rows, descriptionOf(html), year, quartz);
  const photos = gallery(html, pageUrl);
  const yen = selectYen(html);
  const sku = stockToken(rows.get('Stock No.'));
  const stem = card.href.replace(/\.html$/, '');
  const decision = classifyCatalogueItem({
    title,
    text,
    productType: card.classes.find((name) => name !== 'fade-up' && name !== 'box' && name !== 'prd_box') ?? null,
    tags: [],
    vendor: rows.get('Brand') ?? null,
    sourceUrl: pageUrl,
  });
  const holdReason = decision.decision === 'hold'
    ? decision.reason
    : card.classes.includes('par_acs')
    ? 'accessory'
    : undefined;
  if (!holdReason && photos.length < minPhotos) {
    return {
      skip: true,
      reason: `${photos.length} photograph(s), under the ${minPhotos} a catalogue row needs`,
      title,
    };
  }
  const meta: ItemMeta = {
    vendor: rows.get('Brand') ?? null,
    productType: card.classes.includes('par_acs') ? 'par_acs' : null,
    tags: [],
    sku,
    photoCount: photos.length,
    publishedAt: null,
    updatedAt: null,
  };
  return {
    externalId: `select:${sku ?? stem}`,
    title,
    text,
    sourceUrl: pageUrl,
    photoUrls: photos,
    priceCents: yen == null ? null : yen * 100,
    currency: 'JPY',
    available: detailForSale(html),
    meta,
    ...(holdReason ? { holdReason } : {}),
  };
}

function selectOrigin(sourceUrl: string): string | null {
  try {
    const url = new URL(sourceUrl);
    const host = url.hostname.replace(/^www\./, '');
    if (host !== HOST) return null;
    return url.origin;
  } catch {
    return null;
  }
}

async function fetchManual(url: URL, accept: string): Promise<TextResponse | null> {
  try {
    const response = await fetch(url, {
      redirect: 'manual',
      headers: headersForHost(url, null, { 'User-Agent': USER_AGENT, Accept: accept }),
      signal: AbortSignal.timeout(TIMEOUT.source),
    });
    return { status: response.status, body: await response.text() };
  } catch {
    return null;
  }
}

function policyFrom(response: TextResponse) {
  if (
    response.status === 404 ||
    response.status === 410 ||
    (response.status >= 300 && response.status < 400)
  ) {
    return policyFromRobotsResponse(404, '');
  }
  return policyFromRobotsResponse(response.status, response.body);
}

export async function fetchSelectItems(
  sourceUrl: string,
  limit: number,
  minPhotos = 0,
  io: SelectIO = {},
): Promise<AdapterRead | null> {
  const origin = selectOrigin(sourceUrl);
  if (!origin) return null;
  const fetchBody = io.fetchText ?? fetchManual;
  const pause = io.pause ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  const robots = await fetchRobots(new URL('/robots.txt', origin), fetchBody, pause);
  if (!robots) {
    throw new CatalogueRefused('Could not read robots.txt, so this catalogue was not read.');
  }
  const policy = policyFrom(robots);
  assertCrawlDelay(policy.crawlDelayMs);
  const take = createPacer({
    crawlDelayMs: policy.crawlDelayMs,
    floorMs: PAUSE_MS,
    budgetMs: io.budgetMs,
    pause,
  });
  const homeUrl = new URL('/', origin);
  if (!policy.allows(homeUrl)) {
    throw new CatalogueRefused(`robots.txt does not allow ${homeUrl.pathname}, so this catalogue was not read.`);
  }
  if (!(await take())) {
    throw new CatalogueRefused(
      'The pause between requests does not fit in this catalogue read.',
    );
  }
  const home = await fetchBody(homeUrl, 'text/html');
  if (!home || home.status < 200 || home.status >= 300) {
    throw new CatalogueRefused('The SELECT homepage did not answer, so this catalogue was not read.');
  }
  const cards = cardsFromHome(home.body);
  if (!cards) return null;

  const fetchable = cards.filter((card) => !card.sold && !excluded(card));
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
      if (card.sold || !excluded(card)) continue;
      read.skipped.push({
        sourceUrl: new URL(card.href, origin).toString(),
        title: cardTitle(card) || card.href,
        reason: 'rolex',
        meta: null,
      });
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
    const page = new URL(card.href, origin);
    const key = productKey(page.toString());
    if (known && (known.liveUrlKeys.has(key) || known.heldUrlKeys.has(key))) {
      read.unchangedUrlKeys!.push(key);
      continue;
    }
    if (!policy.allows(page)) {
      throw new CatalogueRefused(
        `robots.txt does not allow ${page.pathname}, so this catalogue was not read.`,
      );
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
        title: cardTitle(card) || page.toString(),
        reason: 'product page did not answer',
        meta: null,
      });
      continue;
    }
    const mapped = mapDetail(response.body, page.toString(), card, minPhotos);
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
