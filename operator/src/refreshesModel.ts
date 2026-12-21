export type RefreshRunRow = {
  id: string;
  dealer_id: string;
  dealer_name: string;
  dealer_website: string | null;
  dealer_permission: string;
  finished_at: string;
  ok: boolean;
  skipped: boolean;
  fatal: boolean;
  error: string | null;
  found: number;
  changed: number;
  added: number;
  retired: number;
  relisted: number;
  published: number;
  skipped_listings: number;
  pending: number;
  complete: boolean | null;
  http_status: number | null;
};

export type BatchTotals = {
  shops: number;
  ok: number;
  failed: number;
  skipped: number;
  empty: number;
  incomplete: number;
  found: number;
  added: number;
  changed: number;
  published: number;
  retired: number;
  relisted: number;
  skippedListings: number;
  pending: number;
};

export type RefreshBatch = {
  id: string;
  startedAt: string;
  endedAt: string;
  durationMs: number;
  status: 'ok' | 'partial' | 'failed';
  totals: BatchTotals;
  rows: RefreshRunRow[];
};

export type BatchFilter = 'all' | 'failed' | 'empty' | 'incomplete' | 'changed';

export type ShopRefreshRun = {
  id: string;
  finishedAt: string;
  ok: boolean;
  skipped: boolean;
  fatal: boolean;
  error: string | null;
  found: number;
  changed: number;
  added: number;
  retired: number;
  relisted: number;
  published: number;
  skippedListings: number;
  pending: number;
  complete: boolean | null;
  httpStatus: number | null;
};

export type HoldBreakdown = {
  reason: string;
  live: number;
  total: number;
};

export type ItemError = {
  id: string;
  title: string | null;
  sourceUrl: string;
  error: string;
  available: boolean;
  lastSeenAt: string;
};

export type ShopRefreshDetail = {
  dealer: {
    id: string;
    name: string;
    website: string | null;
    permission: string;
    baselinedAt: string | null;
    lastSyncedAt: string | null;
    lastSyncComplete: boolean | null;
    lastSyncError: string | null;
  };
  runs: ShopRefreshRun[];
  inventory: {
    publishedLive: number;
    missingPhotos: number;
    sourceLive: number;
    sourceQueued: number;
    sourceFailed: number;
    holds: HoldBreakdown[];
  };
  itemErrors: ItemError[];
};

export const BATCH_GAP_MS = 90 * 60 * 1000;

export function groupRefreshBatches(rows: readonly RefreshRunRow[]): RefreshBatch[] {
  const sorted = [...rows].sort(
    (a, b) => new Date(b.finished_at).getTime() - new Date(a.finished_at).getTime(),
  );
  const groups: RefreshRunRow[][] = [];

  for (const row of sorted) {
    const current = groups.at(-1);
    if (!current) {
      groups.push([row]);
      continue;
    }
    const prevMs = new Date(current.at(-1)!.finished_at).getTime();
    const rowMs = new Date(row.finished_at).getTime();
    if (Number.isFinite(prevMs) && Number.isFinite(rowMs) && prevMs - rowMs <= BATCH_GAP_MS) {
      current.push(row);
    } else {
      groups.push([row]);
    }
  }

  return groups.map(buildBatch);
}

export function filterBatchRows(
  rows: readonly RefreshRunRow[],
  filter: BatchFilter,
  query: string,
): RefreshRunRow[] {
  const needle = query.trim().toLowerCase();
  return rows.filter((row) => {
    if (filter === 'failed' && (row.skipped || (row.ok && !row.fatal))) return false;
    if (filter === 'empty' && (!row.ok || row.skipped || row.found > 0)) return false;
    if (filter === 'incomplete' && (row.skipped || row.complete !== false)) return false;
    if (
      filter === 'changed' &&
      row.added === 0 &&
      row.changed === 0 &&
      row.published === 0 &&
      row.retired === 0
    ) {
      return false;
    }
    if (!needle) return true;
    const haystack = [row.dealer_name, row.dealer_website ?? '', row.error ?? '']
      .join(' ')
      .toLowerCase();
    return haystack.includes(needle);
  });
}

export function rowStatus(row: RefreshRunRow): 'skipped' | 'failed' | 'stale' | 'incomplete' | 'empty' | 'ok' {
  if (row.skipped) return 'skipped';
  if (row.fatal) return 'failed';
  if (!row.ok && row.error) return 'stale';
  if (row.complete === false) return 'incomplete';
  if (!row.ok) return 'stale';
  if (row.found === 0) return 'empty';
  return 'ok';
}

export function rowSeverity(row: RefreshRunRow): 'error' | 'warn' | 'ok' | 'muted' {
  const status = rowStatus(row);
  if (status === 'skipped') return 'muted';
  if (status === 'failed') return 'error';
  if (status === 'stale' || status === 'incomplete' || status === 'empty' || row.pending > 0) return 'warn';
  return 'ok';
}

export function rowReasonSummary(row: RefreshRunRow): string {
  if (row.skipped) return 'Skipped (recent run already succeeded)';
  if (!row.ok || row.fatal) {
    const status = row.http_status ? `HTTP ${row.http_status} — ` : '';
    return `${status}${row.error ?? 'Refresh failed'}`;
  }
  const notes: string[] = [];
  if (row.complete === false) notes.push('Incomplete read (stopped on budget or page cap)');
  if (row.found === 0) notes.push('0 publishable watches found (click shop to inspect holds)');
  if (row.pending > 0) notes.push(`${row.pending} still queued to publish`);
  if (notes.length > 0) return notes.join(' · ');
  if (row.added === 0 && row.changed === 0 && row.published === 0 && row.retired === 0) {
    return 'Read clean · no catalogue changes';
  }
  return 'Read clean';
}

export function parseShopRefreshDetail(value: unknown): ShopRefreshDetail {
  const root = record(value);
  const dealer = record(root.dealer);
  const inventory = record(root.inventory);

  return {
    dealer: {
      id: str(dealer.id),
      name: str(dealer.name),
      website: optional(dealer.website),
      permission: str(dealer.permission),
      baselinedAt: optional(dealer.baselined_at),
      lastSyncedAt: optional(dealer.last_synced_at),
      lastSyncComplete: typeof dealer.last_sync_complete === 'boolean' ? dealer.last_sync_complete : null,
      lastSyncError: optional(dealer.last_sync_error),
    },
    runs: array(root.runs).map((item) => {
      const row = record(item);
      return {
        id: str(row.id),
        finishedAt: str(row.finished_at),
        ok: row.ok === true,
        skipped: row.skipped === true,
        fatal: row.fatal === true,
        error: optional(row.error),
        found: num(row.found),
        changed: num(row.changed),
        added: num(row.added),
        retired: num(row.retired),
        relisted: num(row.relisted),
        published: num(row.published),
        skippedListings: num(row.skipped_listings),
        pending: num(row.pending),
        complete: typeof row.complete === 'boolean' ? row.complete : null,
        httpStatus: optionalNum(row.http_status),
      };
    }),
    inventory: {
      publishedLive: num(inventory.published_live),
      missingPhotos: num(inventory.missing_photos),
      sourceLive: num(inventory.source_live),
      sourceQueued: num(inventory.source_queued),
      sourceFailed: num(inventory.source_failed),
      holds: array(inventory.holds).map((item) => {
        const row = record(item);
        return {
          reason: str(row.reason),
          live: num(row.live),
          total: num(row.total),
        };
      }),
    },
    itemErrors: array(root.item_errors).map((item) => {
      const row = record(item);
      return {
        id: str(row.id),
        title: optional(row.title),
        sourceUrl: str(row.source_url),
        error: str(row.error),
        available: row.available === true,
        lastSeenAt: str(row.last_seen_at),
      };
    }),
  };
}

function buildBatch(group: RefreshRunRow[]): RefreshBatch {
  const endedAt = group[0]!.finished_at;
  const startedAt = group.at(-1)!.finished_at;
  const startMs = new Date(startedAt).getTime();
  const endMs = new Date(endedAt).getTime();
  const durationMs = Number.isFinite(startMs) && Number.isFinite(endMs) ? Math.max(0, endMs - startMs) : 0;

  const totals: BatchTotals = {
    shops: group.length,
    ok: 0,
    failed: 0,
    skipped: 0,
    empty: 0,
    incomplete: 0,
    found: 0,
    added: 0,
    changed: 0,
    published: 0,
    retired: 0,
    relisted: 0,
    skippedListings: 0,
    pending: 0,
  };

  for (const row of group) {
    if (row.skipped) {
      totals.skipped += 1;
    } else if (!row.ok || row.fatal) {
      totals.failed += 1;
    } else {
      totals.ok += 1;
      if (row.found === 0) totals.empty += 1;
      if (row.complete === false) totals.incomplete += 1;
    }
    totals.found += row.found;
    totals.added += row.added;
    totals.changed += row.changed;
    totals.published += row.published;
    totals.retired += row.retired;
    totals.relisted += row.relisted;
    totals.skippedListings += row.skipped_listings;
    totals.pending += row.pending;
  }

  const status: RefreshBatch['status'] =
    totals.failed === 0 ? 'ok' : totals.ok === 0 ? 'failed' : 'partial';

  const rows = [...group].sort((a, b) => {
    const rank = (row: RefreshRunRow) => {
      if (!row.ok || row.fatal) return 0;
      if (!row.skipped && row.complete === false) return 1;
      if (!row.skipped && row.found === 0) return 2;
      if (row.skipped) return 4;
      return 3;
    };
    return rank(a) - rank(b) || a.dealer_name.localeCompare(b.dealer_name);
  });

  return {
    id: `${endedAt}:${group[0]!.id}`,
    startedAt,
    endedAt,
    durationMs,
    status,
    totals,
    rows,
  };
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function num(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function optionalNum(value: unknown): number | null {
  if (value == null || value === '') return null;
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function str(value: unknown): string {
  return value == null ? '' : String(value);
}

function optional(value: unknown): string | null {
  if (value == null) return null;
  const text = String(value).trim();
  return text ? text : null;
}
