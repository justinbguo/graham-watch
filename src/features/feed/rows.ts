export type Dated = {
  id: string;
  day: string;
};

export type Size = { width: number; height: number };

export type FeedRow<T extends Dated> =
  | { kind: 'day'; key: string; label: string; isToday: boolean }
  | { kind: 'cards'; key: string; watches: T[] };

const CATALOGUE_ZONE = 'America/Los_Angeles';
const UK_ZONE = 'Europe/London';
const REFRESH_UTC_HOUR = 6;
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
  const yearOption = date.getUTCFullYear() === now.getUTCFullYear() ? {} : { year: 'numeric' as const };
  if (ago === 0 || ago === 1) {
    const shortDate = new Intl.DateTimeFormat('en-US', {
      timeZone: 'UTC',
      month: 'short',
      day: 'numeric',
      ...yearOption,
    }).format(date);
    return ago === 0 ? `Today (${shortDate})` : `Yesterday (${shortDate})`;
  }
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    weekday: 'long',
    month: 'short',
    day: 'numeric',
    ...yearOption,
  }).format(date);
}

function formatRefreshTime(date: Date, timeZone: string): string {
  const time = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
  const zoneLocale = timeZone === UK_ZONE ? 'en-GB' : 'en-US';
  const zone = new Intl.DateTimeFormat(zoneLocale, {
    timeZone,
    timeZoneName: 'short',
  })
    .formatToParts(date)
    .find((part) => part.type === 'timeZoneName')?.value;
  return zone ? `${time} ${zone}` : time;
}

export function refreshScheduleLabel(now: Date): string {
  const refreshAt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), REFRESH_UTC_HOUR));
  return `Each night, the catalog refreshes at ${formatRefreshTime(refreshAt, CATALOGUE_ZONE)} (${formatRefreshTime(refreshAt, UK_ZONE)})`;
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
    if (options.days && watch.day !== day) {
      close();
      day = watch.day;
      rows.push({
        kind: 'day',
        key: `day:${watch.day}`,
        label: dayLabel(watch.day, options.today),
        isToday: watch.day === options.today,
      });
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

export function photoSize(width: number, aspect: number, tallestAspect: number): Size {
  const height = Math.min(width / aspect, width / tallestAspect);
  return { width: height * aspect, height };
}

export function photoFrameSize(width: number, photo: Size, shortestAspect: number): Size {
  return {
    width: photo.width,
    height: Math.max(photo.height, width / shortestAspect),
  };
}

export function cardTextWidth(slot: number, photoWidth: number, minShare: number): number {
  return Math.min(slot, Math.max(photoWidth, slot * minShare));
}
