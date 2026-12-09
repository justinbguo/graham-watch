export type Dated = { id: string; createdAt: string };

export type Size = { width: number; height: number };

export type FeedRow<T extends Dated> =
  | { kind: 'day'; key: string; label: string }
  | { kind: 'cards'; key: string; watches: T[] };

function localDay(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

function daysBetween(earlier: Date, later: Date): number {
  const start = new Date(earlier.getFullYear(), earlier.getMonth(), earlier.getDate());
  const end = new Date(later.getFullYear(), later.getMonth(), later.getDate());
  return Math.round((end.getTime() - start.getTime()) / 86_400_000);
}

export function dayLabel(iso: string, now: Date): string {
  const date = new Date(iso);
  const ago = daysBetween(date, now);
  if (ago === 0) return 'Today';
  if (ago === 1) return 'Yesterday';
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  }).format(date);
}

export function feedRows<T extends Dated>(
  watches: readonly T[],
  columns: number,
  options: { days: boolean; now: Date },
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
      const next = localDay(new Date(watch.createdAt));
      if (next !== day) {
        close();
        day = next;
        rows.push({ kind: 'day', key: `day:${next}`, label: dayLabel(watch.createdAt, options.now) });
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

export function fitPhoto(frame: Size, natural: Size, pixelRatio: number): Size {
  const scale = Math.min(frame.width / natural.width, frame.height / natural.height, 1 / Math.max(pixelRatio, 1));
  return { width: natural.width * scale, height: natural.height * scale };
}
