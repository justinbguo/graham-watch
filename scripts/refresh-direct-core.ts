import { ExtractorUnavailable } from '../supabase/functions/import-listings/extract.ts';
import type { BatchResult } from '../supabase/functions/import-listings/publish.ts';
import type { SyncResult } from '../supabase/functions/import-listings/catalog.ts';
import type { OpenRead } from '../supabase/functions/import-listings/resume.ts';
import { refreshExitCode } from './refresh-run.mjs';

export type CatalogSlice = {
  startPage?: number;
  readAt?: string;
  budgetMs?: number;
};

export type ApprovedDealer = {
  id: string;
  name: string;
  website: string;
  logo_url: string | null;
};

export type DirectShopResult = {
  ok: boolean;
  fatal: boolean;
  skipped: boolean;
  dealerId: string;
  website: string;
  name: string | null;
  error: string | null;
  status: number;
  found: number;
  held: number;
  changed: number;
  added: number;
  retired: number;
  relisted: number;
  published: number;
  listingsSkipped: number;
  pending: number;
  complete: boolean;
  publishError: string | null;
  resumePage?: number;
};

export type DirectShopDeps = {
  rememberIcon: (dealer: ApprovedDealer) => Promise<void>;
  syncCatalog: (dealer: ApprovedDealer, slice?: CatalogSlice) => Promise<SyncResult>;
  recordSync: (dealer: ApprovedDealer, sync: SyncResult) => Promise<void>;
  recordSyncFailure: (dealer: ApprovedDealer, message: string) => Promise<void>;
  queuePublish: (dealer: ApprovedDealer) => Promise<void>;
  publishBatch: (dealer: ApprovedDealer) => Promise<BatchResult>;
  budgetMs?: number;
  loadResume?: (dealer: ApprovedDealer) => Promise<OpenRead | null>;
  saveResume?: (dealer: ApprovedDealer, row: OpenRead) => Promise<void>;
  clearResume?: (dealer: ApprovedDealer) => Promise<void>;
};

export const DEFAULT_CONCURRENCY = 3;
export const MAX_CONCURRENCY = 12;
export const MAX_PUBLISH_BATCHES = 200;
const MAX_DIRECT_SLICES = 500;

export function parseConcurrency(raw: string | undefined): number {
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) return DEFAULT_CONCURRENCY;
  return Math.min(MAX_CONCURRENCY, value);
}

export function shopsToRefresh<T extends { id: string }>(options: {
  eventName: string | undefined;
  force: boolean;
  dealers: T[];
  okDealerIds: ReadonlySet<string>;
}): T[] {
  if (options.eventName !== 'schedule' || options.force) return options.dealers;
  return options.dealers.filter((dealer) => !options.okDealerIds.has(dealer.id));
}

export async function refreshShopDirect(
  dealer: ApprovedDealer,
  deps: DirectShopDeps,
  maxPublishBatches = MAX_PUBLISH_BATCHES,
): Promise<DirectShopResult> {
  const base: DirectShopResult = {
    ok: false,
    fatal: false,
    skipped: false,
    dealerId: dealer.id,
    website: dealer.website,
    name: dealer.name ?? null,
    error: null,
    status: 200,
    found: 0,
    held: 0,
    changed: 0,
    added: 0,
    retired: 0,
    relisted: 0,
    published: 0,
    listingsSkipped: 0,
    pending: 0,
    complete: false,
    publishError: null,
  };

  let sync: SyncResult | undefined;
  const totals = { found: 0, held: 0, changed: 0, added: 0, retired: 0, relisted: 0, skipped: 0 };
  try {
    await deps.rememberIcon(dealer);
    const open = (await deps.loadResume?.(dealer)) ?? null;
    const readAt = open?.readAt ?? new Date().toISOString();
    let startPage = open?.nextPage;
    totals.found = open?.found ?? 0;
    totals.added = open?.added ?? 0;
    totals.changed = open?.changed ?? 0;
    totals.skipped = open?.skipped ?? 0;
    const deadline = deps.budgetMs == null ? null : Date.now() + deps.budgetMs;
    for (let slice = 0; slice < MAX_DIRECT_SLICES; slice += 1) {
      if (slice > 0 && deadline != null && Date.now() >= deadline) break;
      sync = await deps.syncCatalog(dealer, {
        startPage,
        readAt,
        budgetMs: deadline == null ? undefined : Math.max(0, deadline - Date.now()),
      });
      totals.found += sync.found;
      totals.held += sync.held;
      totals.changed += sync.changed;
      totals.added += sync.added;
      totals.retired += sync.retired;
      totals.relisted += sync.relisted;
      totals.skipped += sync.skipped;
      if (sync.nextPage == null || sync.nextPage === startPage) {
        if (sync.nextPage != null) break;
        await deps.clearResume?.(dealer);
        await deps.recordSync(dealer, {
          ...sync,
          found: totals.found,
          held: totals.held,
          changed: totals.changed,
          added: totals.added,
          retired: totals.retired,
          relisted: totals.relisted,
          skipped: totals.skipped,
          complete: true,
        });
        break;
      }
      startPage = sync.nextPage;
      await deps.saveResume?.(dealer, {
        nextPage: sync.nextPage,
        readAt,
        found: totals.found,
        added: totals.added,
        changed: totals.changed,
        skipped: totals.skipped,
      });
      if (deadline == null) break;
    }
  } catch (caught) {
    const message = caught instanceof Error ? caught.message : 'Refresh failed.';
    await deps.recordSyncFailure(dealer, message);
    return {
      ...base,
      error: message,
      fatal: caught instanceof ExtractorUnavailable && caught.config,
    };
  }

  if (!sync) return { ...base, error: 'Refresh failed.' };

  const shop: DirectShopResult = {
    ...base,
    ok: true,
    found: totals.found,
    held: totals.held,
    changed: totals.changed,
    added: totals.added,
    retired: totals.retired,
    relisted: totals.relisted,
    listingsSkipped: totals.skipped,
    complete: sync.nextPage == null,
    resumePage: sync.nextPage ?? undefined,
  };

  if (sync.nextPage != null) return shop;

  try {
    await deps.queuePublish(dealer);
    for (let batch = 0; batch < maxPublishBatches; batch += 1) {
      const step = await deps.publishBatch(dealer);
      shop.published += step.published;
      shop.listingsSkipped += step.skipped;
      shop.pending = step.pending;
      if (step.pending <= 0 || step.processed === 0) break;
    }
  } catch (caught) {
    const message = caught instanceof Error ? caught.message : 'Publish failed.';
    shop.publishError = message;
    shop.fatal = caught instanceof ExtractorUnavailable && caught.config;
  }

  return shop;
}

export async function runDirectRefresh(
  dealers: ApprovedDealer[],
  refreshOne: (dealer: ApprovedDealer) => Promise<DirectShopResult>,
  options: {
    concurrency?: number;
    onShop?: (shop: DirectShopResult, elapsedMs: number) => void;
  } = {},
): Promise<{ results: DirectShopResult[]; exitCode: number }> {
  const limit = Math.max(1, Math.min(options.concurrency ?? DEFAULT_CONCURRENCY, dealers.length || 1));
  const ordered: Array<DirectShopResult | undefined> = new Array(dealers.length);
  let cursor = 0;
  let aborted = false;

  const worker = async () => {
    while (!aborted) {
      const index = cursor;
      cursor += 1;
      if (index >= dealers.length) return;
      const started = Date.now();
      const shop = await refreshOne(dealers[index]);
      ordered[index] = shop;
      options.onShop?.(shop, Date.now() - started);
      if (shop.fatal) aborted = true;
    }
  };

  await Promise.all(Array.from({ length: limit }, () => worker()));
  const results = ordered.filter((row): row is DirectShopResult => row !== undefined);
  return { results, exitCode: refreshExitCode(results) };
}
