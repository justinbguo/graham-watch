export type OpenRead = {
  nextPage: number;
  readAt: string;
  found: number;
  added: number;
  changed: number;
  skipped: number;
};

export const RESUME_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function keptCount(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

export function catalogueReadStoreMissing(error: { code?: string } | null): boolean {
  return error?.code === 'PGRST205' || error?.code === '42P01';
}

export function freshRead(row: OpenRead | null, now = Date.now()): OpenRead | null {
  if (row == null) return null;
  if (!Number.isInteger(row.nextPage) || row.nextPage < 1) return null;
  const ms = new Date(row.readAt).getTime();
  if (!Number.isFinite(ms)) return null;
  if (ms - now > 60 * 1000) return null;
  if (now - ms > RESUME_MAX_AGE_MS) return null;
  return {
    nextPage: row.nextPage,
    readAt: new Date(ms).toISOString(),
    found: keptCount(row.found),
    added: keptCount(row.added),
    changed: keptCount(row.changed),
    skipped: keptCount(row.skipped),
  };
}
