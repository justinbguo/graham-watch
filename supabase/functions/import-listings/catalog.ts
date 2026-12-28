import type { SupabaseClient } from 'npm:@supabase/supabase-js@^2';

import { extractListings } from './extract.ts';
import { contentFingerprint, textFingerprint } from './hash.ts';
import { mapPool } from './pool.ts';
import { freshRead } from './resume.ts';
import { scrape } from './scrape.ts';
import { fetchShopifyItems, type ShopifyIO } from './shopify.ts';
import {
  catalogueComplete,
  productKey,
  type AdapterRead,
  type KnownCatalog,
  type SkippedItem,
  type SourceItem,
} from './source.ts';
import { fetchSelectItems } from './select.ts';
import { fetchShopwareItems } from './shopware.ts';
import { fetchWatchnetItems } from './watchnet.ts';
import { fetchBaseItems } from './base.ts';
import { fetchEccubeItems } from './eccube.ts';
import { fetchCareseItems } from './carese.ts';
import { fetchEderItems } from './uhreneder.ts';
import { fetchPassionsItems } from './passions.ts';
import { fetchSchoeneItems } from './schoene.ts';
import { fetchShuckItems } from './shuck.ts';
import { fetchSquarespaceItems } from './squarespace.ts';
import { fetchWixItems } from './wix.ts';
import { fetchWooCommerceItems } from './woocommerce.ts';

/**
 * How many watches one read may keep. Past this the read is incomplete, and
 * an incomplete read must not retire a watch just because it was not seen.
 *
 * 10000 rather than 1000 because the cap counts the sold archive, and that
 * archive is the bulk of a vintage shop. Danny's Vintage Watches publish
 * about 4300 products and Craft + Tailored about 3700. A 1000 cap stopped
 * inside the watches that are still for sale, then refused to retire anything
 * that fell off the end. 10000 is the same budget as 40 Shopify pages of 250.
 */
export const MAX_CATALOG_ITEMS = 10_000;

/**
 * A grid tile sometimes carries one photo and the product page carries eight,
 * and the catalogue read no longer opens product pages. Anything with a picture
 * is kept here; the real floor is applied at publish time, after hydration.
 */
const MIN_PHOTOS_IN_CATALOG = 1;

/** Rows per upsert. Each carries the shop's full prose for one watch. */
const UPSERT_CHUNK = 100;

function keptCatalogueHold(hold: string | null | undefined): string | null {
  return hold === 'modern'
    || hold === 'refinished_dial'
    || hold === 'undated'
    || hold === 'under_33mm'
    || hold === 'baseline'
    ? hold
    : null;
}

const AVAILABILITY_CHUNK = 200;

/**
 * PostgREST returns at most this many rows when the caller does not ask for
 * the next page. Danny's catalogue is about 4,300 rows. Treating the first
 * page as the whole shop both inflated "added" and sold listings whose rows
 * were on a later page.
 */
export const PAGE_ROWS = 1000;

export async function everyRow<T extends { id: string }>(
  load: (
    from: number,
    to: number
  ) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>
): Promise<T[]> {
  const rows: T[] = [];
  const seen = new Set<string>();
  for (let from = 0; ; from += PAGE_ROWS) {
    const { data, error } = await load(from, from + PAGE_ROWS - 1);
    if (error) throw new Error(error.message);
    const page = data ?? [];
    let fresh = 0;
    for (const row of page) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      rows.push(row);
      fresh += 1;
    }
    if (fresh === 0 || page.length < PAGE_ROWS) return rows;
  }
}

const SOURCE_WRITE_CONCURRENCY = 4;

async function writeSourceItems(
  supabase: SupabaseClient,
  ids: string[],
  patch: { publish?: boolean; available?: boolean; last_seen_at?: string }
) {
  const chunks: string[][] = [];
  for (let start = 0; start < ids.length; start += UPSERT_CHUNK) {
    chunks.push(ids.slice(start, start + UPSERT_CHUNK));
  }
  await mapPool(chunks, SOURCE_WRITE_CONCURRENCY, async (chunk) => {
    const { error } = await supabase
      .from('source_items')
      .update(patch)
      .in('id', chunk);
    if (error) throw new Error(error.message);
  });
}

async function syncAvailability(
  supabase: SupabaseClient,
  dealerId: string,
  ids: string[],
  complete: boolean
) {
  const call = async (part: string[], readComplete: boolean) => {
    let retired = 0;
    let relisted = 0;
    for (let pass = 0; pass < 1000; pass += 1) {
      const availability = await supabase.rpc('sync_source_availability', {
        p_dealer_id: dealerId,
        p_seen_ids: part,
        p_read_complete: readComplete,
      });
      if (availability.error) throw new Error(availability.error.message);
      const counts = (availability.data ?? {}) as {
        retired?: number;
        relisted?: number;
        pending?: boolean;
      };
      retired += Number(counts.retired ?? 0);
      relisted += Number(counts.relisted ?? 0);
      if (!counts.pending) return { retired, relisted };
    }
    throw new Error('availability sweep did not finish');
  };

  if (ids.length <= AVAILABILITY_CHUNK) return call(ids, complete);

  let retired = 0;
  let relisted = 0;
  for (let start = 0; start < ids.length; start += AVAILABILITY_CHUNK) {
    const counts = await call(ids.slice(start, start + AVAILABILITY_CHUNK), false);
    retired += counts.retired;
    relisted += counts.relisted;
  }
  if (complete && ids.length > 0) {
    const counts = await call([ids[0]], true);
    retired += counts.retired;
    relisted += counts.relisted;
  }
  return { retired, relisted };
}

/** The stamp for this refresh. A caller-supplied time has to be from this run. */
export function readStamp(input: string | undefined, now = Date.now()): string {
  const ms = input ? new Date(input).getTime() : Number.NaN;
  if (!Number.isFinite(ms) || Math.abs(now - ms) > 6 * 60 * 60 * 1000) {
    return new Date(now).toISOString();
  }
  return new Date(ms).toISOString();
}

function catalogReadAt(options: { scheduled?: boolean; readAt?: string }): string {
  if (options.scheduled && options.readAt) {
    const kept = freshRead({
      nextPage: 1,
      readAt: options.readAt,
      found: 0,
      added: 0,
      changed: 0,
      skipped: 0,
    });
    if (kept) return kept.readAt;
  }
  return readStamp(options.readAt);
}

const SCHEDULED_SHOPIFY_PAGES = 1;

/**
 * Two ways in. If the site hands us its own structured data we take it, keeping
 * the shop's own stock state intact. Otherwise we scrape the page and ask the
 * model to find the watches, which is the same job with worse inputs.
 */
const ADAPTERS: Record<
  string,
  (
    url: string,
    limit: number,
    minPhotos: number,
    slice?: CatalogSlice
  ) => Promise<AdapterRead | null>
> = {
  select: (url, limit, minPhotos, slice) =>
    fetchSelectItems(url, limit, minPhotos, {
      startPage: slice?.startPage,
      maxPages: slice?.scheduled ? undefined : slice?.maxPages,
      budgetMs: slice?.budgetMs,
      fetchText: slice?.fetchText,
      pause: slice?.pause,
      known: slice?.known,
    }),
  shopware: (url, limit, minPhotos, slice) =>
    fetchShopwareItems(url, limit, minPhotos, {
      startPage: slice?.startPage,
      maxPages: slice?.scheduled ? undefined : slice?.maxPages,
      budgetMs: slice?.budgetMs,
      fetchText: slice?.fetchText,
      pause: slice?.pause,
      known: slice?.known,
    }),
  watchnet: (url, limit, minPhotos, slice) =>
    fetchWatchnetItems(url, limit, minPhotos, {
      startPage: slice?.startPage,
      maxPages: slice?.scheduled ? undefined : slice?.maxPages,
      budgetMs: slice?.budgetMs,
      fetchText: slice?.fetchText,
      pause: slice?.pause,
      known: slice?.known,
    }),
  base: (url, limit, minPhotos, slice) =>
    fetchBaseItems(url, limit, minPhotos, {
      startPage: slice?.startPage,
      maxPages: slice?.scheduled ? undefined : slice?.maxPages,
      budgetMs: slice?.budgetMs,
      fetchText: slice?.fetchText,
      pause: slice?.pause,
      known: slice?.known,
    }),
  eccube: (url, limit, minPhotos, slice) =>
    fetchEccubeItems(url, limit, minPhotos, {
      startPage: slice?.startPage,
      maxPages: slice?.scheduled ? undefined : slice?.maxPages,
      budgetMs: slice?.budgetMs,
      fetchText: slice?.fetchText,
      pause: slice?.pause,
      known: slice?.known,
    }),
  carese: (url, limit, minPhotos, slice) =>
    fetchCareseItems(url, limit, minPhotos, {
      startPage: slice?.startPage,
      maxPages: slice?.scheduled ? undefined : slice?.maxPages,
      budgetMs: slice?.budgetMs,
      fetchText: slice?.fetchText,
      pause: slice?.pause,
      known: slice?.known,
    }),
  uhreneder: (url, limit, minPhotos, slice) =>
    fetchEderItems(url, limit, minPhotos, {
      startPage: slice?.startPage,
      maxPages: slice?.scheduled ? undefined : slice?.maxPages,
      fetchText: slice?.fetchText,
      pause: slice?.pause,
      budgetMs: slice?.budgetMs,
      known: slice?.known,
    }),
  passions: (url, limit, minPhotos, slice) =>
    fetchPassionsItems(url, limit, minPhotos, {
      startPage: slice?.startPage,
      maxPages: slice?.scheduled ? undefined : slice?.maxPages,
      fetchText: slice?.fetchText,
      pause: slice?.pause,
      budgetMs: slice?.budgetMs,
      known: slice?.known,
    }),
  schoene: (url, limit, minPhotos, slice) =>
    fetchSchoeneItems(url, limit, minPhotos, {
      startPage: slice?.startPage,
      maxPages: slice?.scheduled ? undefined : slice?.maxPages,
      fetchText: slice?.fetchText,
      pause: slice?.pause,
      budgetMs: slice?.budgetMs,
      known: slice?.known,
    }),
  shuck: (url, limit, minPhotos, slice) =>
    fetchShuckItems(url, limit, minPhotos, {
      startPage: slice?.startPage,
      maxPages: slice?.scheduled ? undefined : slice?.maxPages,
      fetchText: slice?.fetchText,
      pause: slice?.pause,
      budgetMs: slice?.budgetMs,
      known: slice?.known,
    }),
  shopify: (url, limit, minPhotos, slice) =>
    fetchShopifyItems(url, limit, minPhotos, {
      startPage: slice?.startPage,
      maxPages: slice?.scheduled && !slice?.direct ? SCHEDULED_SHOPIFY_PAGES : slice?.maxPages,
      pageSize: slice?.pageSize,
      budgetMs: slice?.budgetMs,
      fetchText: slice?.fetchText,
      pause: slice?.pause,
      known: slice?.known,
    }),
  squarespace: (url, limit, minPhotos, slice) =>
    fetchSquarespaceItems(url, limit, minPhotos, {
      startPage: slice?.startPage,
      maxPages: slice?.scheduled ? undefined : slice?.maxPages,
      budgetMs: slice?.budgetMs,
      fetchText: slice?.fetchText,
      pause: slice?.pause,
      known: slice?.known,
    }),
  woocommerce: (url, limit, minPhotos, slice) =>
    fetchWooCommerceItems(url, limit, minPhotos, {
      startPage: slice?.startPage,
      maxPages: slice?.maxPages,
      pageSize: slice?.pageSize,
      budgetMs: slice?.budgetMs,
      fetchText: slice?.fetchText,
      pause: slice?.pause,
    }),
  wix: (url, limit, minPhotos, slice) =>
    fetchWixItems(url, limit, minPhotos, {
      startPage: slice?.startPage,
      maxPages: slice?.direct ? 10_000 : slice?.scheduled ? undefined : slice?.maxPages,
      budgetMs: slice?.budgetMs,
      fetchText: slice?.fetchText,
      pause: slice?.pause,
    }),
};

export const PAGES_PER_CALL = 1;

/** One slice of a paged catalogue feed. Absent means read the feed in this call. */
export type CatalogSlice = {
  startPage?: number;
  maxPages?: number;
  pageSize?: number;
  budgetMs?: number;
  scheduled?: boolean;
  direct?: boolean;
  preferredProvider?: string | null;
  known?: KnownCatalog;
  fetchText?: ShopifyIO['fetchText'];
  pause?: ShopifyIO['pause'];
};

/**
 * The first adapter that recognises the shop.
 *
 * Recognised, not productive: a shop whose every product was discarded still
 * belongs to its adapter, and falling through to the scraper there would pay a
 * model call to re-read a feed we already understood.
 */
function orderedAdapters(preferredProvider?: string | null) {
  const entries = Object.entries(ADAPTERS);
  if (!preferredProvider || !(preferredProvider in ADAPTERS)) return entries;
  return [
    [preferredProvider, ADAPTERS[preferredProvider]] as const,
    ...entries.filter(([name]) => name !== preferredProvider),
  ];
}

export async function adapterItems(
  sourceUrl: string,
  limit: number,
  minPhotos = MIN_PHOTOS_IN_CATALOG,
  slice?: CatalogSlice
): Promise<{ provider: string } & AdapterRead | null> {
  for (const [name, run] of orderedAdapters(slice?.preferredProvider)) {
    const read = await run(sourceUrl, limit, minPhotos, slice);
    // `recognized` covers a feed that answered and kept nothing. Without it an
    // empty Shopify shop fell through to the scraper.
    if (read && (read.recognized || read.items.length || read.skipped.length)) {
      return { provider: name, ...read };
    }
  }
  return null;
}

export type CatalogRead = {
  provider: string;
  items: SourceItem[];
  /** What the shop publishes that is not a watch we can hold, and why. */
  skipped: SkippedItem[];
  unchangedExternalIds?: string[];
  unchangedUrlKeys?: string[];
  /** Pre-typed by the page read, so these skip the extraction queue entirely. */
  extracted: Map<string, Record<string, unknown>>;
  /** False when the walk stopped before the feed ended. See catalogueComplete. */
  complete?: boolean;
  /** Set when a Shopify call stopped on its page budget. */
  nextPage?: number;
};

/**
 * Reads a shop's catalogue without publishing anything.
 *
 * The adapter path costs nothing but HTTP. The fallback path has to ask the
 * model to find the watches on the page, but that is one call for the whole
 * page rather than one per watch, so a catalogue read stays cheap either way.
 */
export async function readCatalog(
  sourceUrl: string,
  limit: number,
  slice?: CatalogSlice
): Promise<CatalogRead> {
  const found = await adapterItems(sourceUrl, limit, MIN_PHOTOS_IN_CATALOG, slice);
  if (found) {
    return {
      provider: found.provider,
      items: found.items,
      skipped: found.skipped,
      unchangedExternalIds: found.unchangedExternalIds,
      unchangedUrlKeys: found.unchangedUrlKeys,
      extracted: new Map(),
      complete: found.complete,
      nextPage: found.nextPage,
    };
  }

  const { markdown, provider } = await scrape(sourceUrl);
  const listings = await extractListings(markdown, sourceUrl);

  const items: SourceItem[] = [];
  const extracted = new Map<string, Record<string, unknown>>();

  for (const listing of listings) {
    const itemUrl = listing.source_url ?? sourceUrl;
    const externalId = productKey(itemUrl);
    const photoUrls = listing.photo_urls.filter((url) => url.startsWith('http'));

    items.push({
      externalId,
      title: [listing.brand, listing.model].filter(Boolean).join(' '),
      // The page read already turned prose into fields, so there is nothing
      // left for a second model call to read.
      text: listing.description ?? '',
      sourceUrl: itemUrl,
      photoUrls,
      priceCents: listing.price_cents,
      currency: listing.currency,
      // A scraped page states no stock. The extractor is told to skip anything
      // marked sold, which is weaker than a feed but all this path has.
      available: true,
    });

    const { photo_urls: _photos, source_url: _source, ...fields } = listing;
    extracted.set(externalId, fields);
  }

  // One scraped page is not the shop. On 8 Nov 2026 Cool Vintage's homepage
  // scraped as zero watches and a "complete" read sold all 85 listings.
  return { provider, items, skipped: [], extracted, complete: false };
}

export type SyncResult = {
  provider: string;
  found: number;
  added: number;
  changed: number;
  adopted: number;
  retired: number;
  /** Watches a feed-sourced sold cleared because the shop listed them again. */
  relisted: number;
  /** For sale right now, of the ones found. The rest are the shop's sold stock. */
  forSale: number;
  held: number;
  /** Products the shop publishes that this read refused, and will not hold. */
  skipped: number;
  /** False when the shop has more watches than one read is allowed to walk. */
  complete: boolean;
  /** Next Shopify page when this call stopped on a budget. */
  nextPage?: number;
};

export type SyncOptions = CatalogSlice & {
  /** Shared by every slice of one nightly run, so absence is judged once at the end. */
  readAt?: string;
};

/**
 * Reconciles a shop's catalogue into `source_items`: one upsert per product,
 * then availability against what the read actually saw.
 *
 * This is the whole of a refresh that touches the dealer's site. It is
 * idempotent — running it twice in a row changes nothing the second time — so
 * the same call serves a dealer tapping refresh, a first connection, and a
 * schedule later on.
 */
type ExistingSourceRow = {
  id: string;
  provider?: string | null;
  external_id: string;
  source_url: string | null;
  content_hash: string;
  available: boolean;
  hold_reason: string | null;
  listing_id: string | null;
};

function inferProvider(rows: ExistingSourceRow[]): string | null {
  const counts = new Map<string, number>();
  for (const row of rows) {
    if (!row.provider || !(row.provider in ADAPTERS)) continue;
    counts.set(row.provider, (counts.get(row.provider) ?? 0) + 1);
  }
  let best: string | null = null;
  let bestCount = 0;
  for (const [name, count] of counts) {
    if (count > bestCount) {
      best = name;
      bestCount = count;
    }
  }
  return best;
}

function buildKnownCatalog(rows: ExistingSourceRow[]): KnownCatalog {
  const liveExternalIds = new Set<string>();
  const liveUrlKeys = new Set<string>();
  const heldExternalIds = new Set<string>();
  const heldUrlKeys = new Set<string>();
  const soldExternalIds = new Set<string>();
  const soldUrlKeys = new Set<string>();

  for (const row of rows) {
    const urlKey = row.source_url ? productKey(row.source_url) : null;
    if (row.hold_reason != null) {
      heldExternalIds.add(row.external_id);
      if (urlKey) heldUrlKeys.add(urlKey);
    } else if (row.available) {
      liveExternalIds.add(row.external_id);
      if (urlKey) liveUrlKeys.add(urlKey);
    } else {
      soldExternalIds.add(row.external_id);
      if (urlKey) soldUrlKeys.add(urlKey);
    }
  }

  return {
    liveExternalIds,
    liveUrlKeys,
    heldExternalIds,
    heldUrlKeys,
    soldExternalIds,
    soldUrlKeys,
  };
}

export async function syncCatalog(
  supabase: SupabaseClient,
  dealerId: string,
  sourceUrl: string,
  limit: number,
  options: SyncOptions = {}
): Promise<SyncResult> {
  const before = await everyRow<ExistingSourceRow>((from, to) =>
    supabase
      .from('source_items')
      .select('id, provider, external_id, source_url, content_hash, available, hold_reason, listing_id')
      .eq('dealer_id', dealerId)
      .order('id')
      .range(from, to)
  );

  const known = new Map(before.map((row) => [row.external_id, row]));
  const knownByUrl = new Map<string, ExistingSourceRow>();
  for (const row of before) {
    if (row.source_url) knownByUrl.set(productKey(row.source_url), row);
  }
  const knownCatalog = options.known ?? buildKnownCatalog(before);
  const preferredProvider = options.preferredProvider ?? inferProvider(before);

  const { data: dealerRow, error: dealerError } = await supabase
    .from('dealers')
    .select('baselined_at')
    .eq('id', dealerId)
    .maybeSingle();
  if (dealerError) throw new Error(dealerError.message);
  const baselining = dealerRow?.baselined_at == null;

  const {
    provider,
    items,
    skipped,
    unchangedExternalIds = [],
    unchangedUrlKeys = [],
    extracted,
    complete: feedComplete,
    nextPage,
  } = await readCatalog(sourceUrl, limit, { ...options, known: knownCatalog, preferredProvider });
  const readAt = catalogReadAt(options);

  // Either the whole read is pre-typed (the page path types every watch on the
  // way past) or none of it is. Mixing the two would make a ragged payload, and
  // PostgREST needs every row in a bulk upsert to carry the same keys.
  const preTyped = extracted.size > 0;

  // Built and written a chunk at a time. `raw` is the shop's full prose, so
  // a second array of every watch would sit next to `items` until the request
  // ended. The isolate has 256MB, and the catalogue read shares it with
  // nothing else only because publish is a later request.
  let added = 0;
  let changed = 0;
  const stampIds = new Set<string>();
  for (let start = 0; start < items.length; start += UPSERT_CHUNK) {
    const evaluated = await Promise.all(
      items.slice(start, start + UPSERT_CHUNK).map(async (item) => {
        const previous = known.get(item.externalId);
        const contentHash = await contentFingerprint(item);
        const nextHoldReason =
          item.holdReason
          ?? keptCatalogueHold(previous?.hold_reason)
          ?? (baselining ? 'baseline' : null);
        const unchanged =
          previous !== undefined &&
          !preTyped &&
          previous.content_hash === contentHash &&
          previous.available === item.available &&
          previous.hold_reason === nextHoldReason;
        if (unchanged) {
          if ((previous.available && previous.hold_reason == null) || previous.listing_id != null) {
            stampIds.add(previous.id);
          }
          return null;
        }
        const textHash = await textFingerprint(item);

        return {
          dealer_id: dealerId,
          provider,
          external_id: item.externalId,
          source_url: item.sourceUrl,
          raw: item,
          text_hash: textHash,
          content_hash: contentHash,
          available: item.available,
          last_seen_at: readAt,
          hold_reason: nextHoldReason,
          error: null,
          // publish, applied_hash, photos_hash, listing_id and first_seen_at are
          // omitted on purpose: PostgREST only overwrites the keys it is sent, so
          // leaving them out is what preserves a dealer's choices across a
          // refresh. Sending `extracted: null` here would throw away every
          // extraction we have paid for.
          ...(preTyped
            ? { extracted: extracted.get(item.externalId) ?? null, extracted_hash: textHash }
            : {}),
        };
      })
    );
    const rows = evaluated.filter((row): row is NonNullable<typeof row> => row !== null);
    if (rows.length === 0) continue;

    for (const row of rows) {
      if (row.hold_reason) continue;
      const previous = known.get(row.external_id);
      if (previous === undefined) added += 1;
      else if (previous.content_hash !== row.content_hash) changed += 1;
    }

    const { error } = await supabase
      .from('source_items')
      .upsert(rows, { onConflict: 'dealer_id,external_id' });
    if (error) throw new Error(error.message);
  }

  let unchangedWatchCount = 0;
  let unchangedForSaleCount = 0;
  let heldLiveCount = 0;
  const accountedUnchanged = new Set<string>();
  for (const extId of unchangedExternalIds) {
    const row = known.get(extId);
    if (!row || accountedUnchanged.has(row.id)) continue;
    accountedUnchanged.add(row.id);
    if ((row.available && row.hold_reason == null) || row.listing_id != null) {
      stampIds.add(row.id);
    }
    if (row.hold_reason == null) {
      unchangedWatchCount += 1;
      if (row.available) unchangedForSaleCount += 1;
    } else if (row.available) {
      heldLiveCount += 1;
    }
  }
  for (const urlKey of unchangedUrlKeys) {
    const row = knownByUrl.get(urlKey);
    if (!row || accountedUnchanged.has(row.id)) continue;
    accountedUnchanged.add(row.id);
    if ((row.available && row.hold_reason == null) || row.listing_id != null) {
      stampIds.add(row.id);
    }
    if (row.hold_reason == null) {
      unchangedWatchCount += 1;
      if (row.available) unchangedForSaleCount += 1;
    } else if (row.available) {
      heldLiveCount += 1;
    }
  }

  if (stampIds.size > 0) {
    await writeSourceItems(supabase, [...stampIds], { last_seen_at: readAt });
  }

  const queuedHolds = await everyRow<{ id: string }>((from, to) =>
    supabase
      .from('source_items')
      .select('id')
      .eq('dealer_id', dealerId)
      .eq('publish', true)
      .not('hold_reason', 'is', null)
      .order('id')
      .range(from, to)
  );
  await writeSourceItems(supabase, queuedHolds.map((row) => row.id), { publish: false });

  const watches = items.filter((item) => !item.holdReason);

  if (nextPage != null) {
    return {
      provider,
      found: watches.length + unchangedWatchCount,
      held: heldLiveCount,
      added,
      changed,
      adopted: 0,
      retired: 0,
      relisted: 0,
      forSale: watches.filter((item) => item.available).length + unchangedForSaleCount,
      skipped: skipped.length + (items.length - watches.length),
      complete: false,
      nextPage,
    };
  }

  const adopted = await supabase.rpc('adopt_existing_listings', { p_dealer_id: dealerId });
  if (adopted.error) throw new Error(adopted.error.message);

  const linkedSeen = await everyRow<{ id: string }>((from, to) =>
    supabase
      .from('source_items')
      .select('id')
      .eq('dealer_id', dealerId)
      .not('listing_id', 'is', null)
      .gte('last_seen_at', readAt)
      .order('last_seen_at')
      .order('id')
      .range(from, to)
  );
  const seen = linkedSeen.length > 0
    ? linkedSeen
    : await everyRow<{ id: string }>((from, to) =>
      supabase
        .from('source_items')
        .select('id')
        .eq('dealer_id', dealerId)
        .gte('last_seen_at', readAt)
        .order('last_seen_at')
        .order('id')
        .range(from, to)
    );

  const feedEnded = catalogueComplete({ items, complete: feedComplete }, limit);
  const complete = feedEnded;
  if (baselining && complete) {
    const { error: baselineError } = await supabase
      .from('dealers')
      .update({ baselined_at: readAt })
      .eq('id', dealerId)
      .is('baselined_at', null);
    if (baselineError) throw new Error(baselineError.message);
  }
  const counts = await syncAvailability(
    supabase,
    dealerId,
    (seen ?? []).map((row) => row.id),
    complete
  );
  const retired = counts.retired;
  const relisted = counts.relisted;

  // A product that left a finished feed stays available in source_items
  // otherwise, and the catalogue count keeps offering it.
  if (complete) {
    const stale = await everyRow<{ id: string; hold_reason: string | null }>((from, to) =>
      supabase
        .from('source_items')
        .select('id, hold_reason')
        .eq('dealer_id', dealerId)
        .lt('last_seen_at', readAt)
        .or('available.eq.true,publish.eq.true')
        .order('last_seen_at')
        .order('id')
        .range(from, to)
    );
    const staleUnheld = stale.filter((row) => row.hold_reason == null).map((row) => row.id);
    if (staleUnheld.length > 0) {
      await writeSourceItems(supabase, staleUnheld, {
        available: false,
        publish: false,
      });
    }
  }

  return {
    provider,
    found: watches.length + unchangedWatchCount,
    held: heldLiveCount,
    added,
    changed,
    adopted: (adopted.data as number) ?? 0,
    retired,
    relisted,
    forSale: watches.filter((item) => item.available).length + unchangedForSaleCount,
    skipped: skipped.length + (items.length - watches.length),
    complete,
  };
}
