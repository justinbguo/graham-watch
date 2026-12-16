import { headersForHost } from '../_shared/outbound.mjs';
import { TIMEOUT } from '../_shared/timeouts.ts';

/**
 * What the shop's own feed says about a product beyond the watch itself.
 *
 * None of it reaches a buyer. It is here because a single count cannot explain
 * a shop: Collectors Corner NY publish 970 products, 87 of which are for sale,
 * and the difference is only visible per product.
 */
export type ItemMeta = {
  vendor: string | null;
  productType: string | null;
  tags?: string[];
  sku: string | null;
  photoCount: number;
  publishedAt: string | null;
  updatedAt: string | null;
};

/** A product the read saw and did not keep, and why. */
export type SkippedItem = {
  sourceUrl: string;
  title: string;
  reason: string;
  meta: ItemMeta | null;
};

/**
 * One pass over a shop's feed: what it kept, and what it threw away.
 *
 * The discards used to be a `return null` inside a map. A shop whose watches
 * all fell out of that filter looked identical to a shop with no watches, and
 * the only way to tell them apart was to read the adapter.
 */
export type KnownCatalog = {
  liveExternalIds: ReadonlySet<string>;
  liveUrlKeys: ReadonlySet<string>;
  heldExternalIds: ReadonlySet<string>;
  heldUrlKeys: ReadonlySet<string>;
  soldExternalIds: ReadonlySet<string>;
  soldUrlKeys: ReadonlySet<string>;
};

export type AdapterRead = {
  items: SourceItem[];
  skipped: SkippedItem[];
  unchangedExternalIds?: string[];
  unchangedUrlKeys?: string[];
  /**
   * The feed answered in this adapter's shape. An empty shop is still its
   * platform: falling through to the scraper would pay a model call to
   * re-read a catalogue we already understood.
   */
  recognized?: boolean;
  /**
   * False when the walk stopped before the feed ended. Omitted means the
   * caller infers it from the item cap, which is all a one-page scrape can do.
   */
  complete?: boolean;
  /**
   * The next Shopify page when this call stopped on a budget, not on the end
   * of the feed. The nightly script calls again. One request cannot hash
   * The Watch Preserve's 8,571 products: that died HTTP 546 on 8 Nov 2026.
   */
  nextPage?: number;
};

/**
 * One watch as the dealer's own site describes it, before any model has guessed
 * at it. Every platform adapter reduces to this, so the importer never needs to
 * know which shop software it is talking to.
 */
export type SourceItem = {
  /**
   * The platform's own product id where it publishes one, falling back to the
   * URL path. Keying on the path alone meant a dealer editing a product slug
   * read as a brand new watch, while the old one stayed on offer forever.
   */
  externalId: string;
  title: string;
  text: string;
  sourceUrl: string;
  photoUrls: string[];
  priceCents: number | null;
  currency: string | null;
  /**
   * False only when the shop states the watch is gone. A feed that says nothing
   * about stock is not announcing a sale, so silence has to read as available —
   * the other way round empties an import from any shop we misread.
   */
  available: boolean;
  holdReason?: 'strap' | 'accessory' | 'clock' | 'not_a_watch';
  /** The operator reviewed this snapshot, so publishing must not replace it. */
  operatorEdited?: boolean;
  /** Absent on rows stored before the operator console needed to show this. */
  meta?: ItemMeta;
};

export const USER_AGENT = 'GrahamBot/0.1 (+https://graham.watch)';

/**
 * Identifies one product across the several URLs that reach it. An import
 * started from `https://www.shop.com` stores `www` URLs; a sweep reads the
 * dealer's saved website, which has `www` stripped. Comparing the raw strings
 * made those the same watch twice, and made a sweep match nothing at all.
 */
export function productKey(raw: string): string {
  try {
    return new URL(raw).pathname.replace(/\/+$/, '').toLowerCase();
  } catch {
    return raw;
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Json = any;

/** A fetched body, or null when the socket failed before a status arrived. */
export type TextResponse = { status: number; body: string; retryAfterMs?: number | null };

const MAX_RETRY_AFTER_MS = 120_000;

export function parseRetryAfterMs(raw: string | null, now = Date.now()): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (!Number.isFinite(seconds) || seconds <= 0) return null;
    return Math.min(seconds * 1000, MAX_RETRY_AFTER_MS);
  }
  const at = Date.parse(trimmed);
  if (!Number.isFinite(at)) return null;
  const delta = at - now;
  if (delta <= 0) return null;
  return Math.min(delta, MAX_RETRY_AFTER_MS);
}

/**
 * Whether a read may retire watches it did not see.
 *
 * Adapters that know set `complete`. A page cap or a failed page is false
 * even when fewer watches were kept than the item limit — that used to look
 * like the end of the shop, and a complete read retires whatever it missed.
 */
export function catalogueComplete(
  read: { items: readonly unknown[]; complete?: boolean },
  limit: number
): boolean {
  if (typeof read.complete === 'boolean') return read.complete;
  return read.items.length < limit;
}

function bodyLooksLikeHtml(body: string): boolean {
  const head = body.trim().slice(0, 256).toLowerCase();
  return head.startsWith('<!doctype') || head.startsWith('<html') || head.startsWith('<head');
}

export function shouldRetryViaProxy(response: TextResponse | null, accept: string): boolean {
  if (!response) return true;
  if (response.status === 403 || response.status === 429 || response.status >= 500) return true;
  if (
    response.status >= 200 &&
    response.status < 300 &&
    (accept.includes('text/plain') || accept.includes('application/json')) &&
    bodyLooksLikeHtml(response.body)
  ) {
    return true;
  }
  return false;
}

let cachedProxyUrl: string | null = null;
let cachedProxyClient: Deno.HttpClient | null = null;

function proxyClient(): Deno.HttpClient | null {
  if (typeof Deno === 'undefined' || typeof Deno.createHttpClient !== 'function') return null;
  const raw = Deno.env.get('GRAHAM_FETCH_PROXY_URL')?.trim() || null;
  if (!raw) return null;
  if (cachedProxyClient && cachedProxyUrl === raw) return cachedProxyClient;
  try {
    cachedProxyClient = Deno.createHttpClient({ proxy: { url: raw } });
    cachedProxyUrl = raw;
    return cachedProxyClient;
  } catch {
    return null;
  }
}

async function fetchOnce(
  url: URL,
  accept: string,
  client?: Deno.HttpClient,
): Promise<TextResponse | null> {
  try {
    const init: RequestInit & { client?: Deno.HttpClient } = {
      headers: headersForHost(url, null, { 'User-Agent': USER_AGENT, Accept: accept }),
      signal: AbortSignal.timeout(TIMEOUT.source),
      ...(client ? { client } : {}),
    };
    const response = await fetch(url, init);
    return {
      status: response.status,
      body: await response.text(),
      retryAfterMs: parseRetryAfterMs(response.headers.get('retry-after')),
    };
  } catch {
    return null;
  }
}

export async function fetchText(url: URL, accept: string): Promise<TextResponse | null> {
  const direct = await fetchOnce(url, accept);
  if (!shouldRetryViaProxy(direct, accept)) return direct;
  const client = proxyClient();
  if (!client) return direct;
  return (await fetchOnce(url, accept, client)) ?? direct;
}

export async function fetchJson(url: URL): Promise<Json | null> {
  const response = await fetchText(url, 'application/json');
  if (!response || response.status < 200 || response.status >= 300) return null;
  try {
    return JSON.parse(response.body);
  } catch {
    return null;
  }
}
