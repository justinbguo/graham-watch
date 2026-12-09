export type Dated = { id: string; day: string };

export type Size = { width: number; height: number };

export type FeedRow<T extends Dated> =
  | { kind: 'day'; key: string; label: string }
  | { kind: 'cards'; key: string; watches: T[] };

const CATALOGUE_ZONE = 'America/Los_Angeles';
const DAY_MS = 86_400_000;

export function catalogueToday(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: CATALOGUE_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

function dayStart(day: string): Date {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, date));
}

export function dayLabel(day: string, today: string): string {
  const date = dayStart(day);
  const now = dayStart(today);
  const ago = Math.round((now.getTime() - date.getTime()) / DAY_MS);
  if (ago === 0) return 'Today';
  if (ago === 1) return 'Yesterday';
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    weekday: 'long',
    month: 'short',
    day: 'numeric',
    ...(date.getUTCFullYear() === now.getUTCFullYear() ? {} : { year: 'numeric' }),
  }).format(date);
}

export function feedRows<T extends Dated>(
  watches: readonly T[],
  columns: number,
  options: { days: boolean; today: string },
): FeedRow<T>[] {
  const rows: FeedRow<T>[] = [];
  let day: string | null = null;
  let run: T[] = [];
  const close = () => {
    for (let i = 0; i < run.length; i += columns) {
      const watches = run.slice(i, i + columns);
      rows.push({ kind: 'cards', key: watches.map((watch) => watch.id).join(':'), watches });
    }
    run = [];
  };
  for (const watch of watches) {
    if (options.days) {
      if (watch.day !== day) {
        close();
        day = watch.day;
        rows.push({ kind: 'day', key: `day:${watch.day}`, label: dayLabel(watch.day, options.today) });
      }
    }
    run.push(watch);
  }
  close();
  return rows;
}

export function feedColumns(width: number, breakpoints: { fourAcross: number; threeAcross: number }): number {
  if (width >= breakpoints.fourAcross) return 4;
  if (width >= breakpoints.threeAcross) return 3;
  return 2;
}

export function photoLayout(
  width: number,
  aspect: number,
  limits: { tallestAspect: number; widestAspect: number },
): { frame: Size; photo: Size } {
  const frameAspect = Math.min(Math.max(aspect, limits.tallestAspect), limits.widestAspect);
  const frame = { width, height: width / frameAspect };
  const photo =
    aspect < frameAspect ? { width: frame.height * aspect, height: frame.height } : { width, height: width / aspect };
  return { frame, photo };
}
