const PACIFIC = 'America/Los_Angeles';

const FORMATS = {
  date: new Intl.DateTimeFormat('en-US', {
    timeZone: PACIFIC,
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }),
  dateTime: new Intl.DateTimeFormat('en-US', {
    timeZone: PACIFIC,
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }),
  time: new Intl.DateTimeFormat('en-US', {
    timeZone: PACIFIC,
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
  }),
};

export function formatPacific(
  iso: string | null | undefined,
  style: keyof typeof FORMATS = 'dateTime',
): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return FORMATS[style].format(date);
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0s';
  const totalSeconds = Math.round(ms / 1000);
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes < 60) return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const remMinutes = minutes % 60;
  return remMinutes > 0 ? `${hours}h ${remMinutes}m` : `${hours}h`;
}
