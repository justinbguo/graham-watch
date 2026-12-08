export type AgeInput = {
  title: string;
  text?: string | null;
  year?: number | null;
  sourceUrl?: string | null;
};

export const VINTAGE_DEALER_HOSTS: readonly string[] = ['vintage.example'];

const HOSTS = new Set(VINTAGE_DEALER_HOSTS);

function blob(input: AgeInput): string {
  return `${input.title}\n${input.text ?? ''}`;
}

function statedYear(value: string): boolean {
  return /\b(?:1[7-9]\d{2}|20\d{2})\b/.test(value);
}

function decade(value: string): boolean {
  return (
    /\b(?:1[7-9]\d0s|20[0-2]0s)\b/i.test(value) ||
    /\b(?:[2-9]0)'?s\b/i.test(value) ||
    /\b(?:twenties|thirties|forties|fifties|sixties|seventies|eighties|nineties)\b/i.test(value)
  );
}

function decadeBefore1980(value: string): boolean {
  if (/\b(?:1[7-9][0-6]0s)\b/i.test(value)) return true;
  if (/\b1970s\b/i.test(value)) return true;
  if (/\b(?:[2-7]0)'?s\b/i.test(value)) return true;
  return /\b(?:twenties|thirties|forties|fifties|sixties|seventies)\b/i.test(value);
}

function yearBefore1980(value: string): boolean {
  for (const match of value.matchAll(/\b(1[7-9]\d{2})\b/g)) {
    const year = Number(match[1]);
    if (year <= 1979) return true;
  }
  return false;
}

function circa(value: string): boolean {
  return /\b(?:circa|c\.|ca\.)\s*(?:1[7-9]\d{2}|20\d{2}|[2-9]0'?s|twenties|thirties|forties|fifties|sixties|seventies|eighties|nineties)\b/i.test(
    value,
  );
}

function labeledRefIsVintage(reference: number): boolean {
  if (reference >= 100 && reference <= 999) return true;
  if (reference >= 1700 && reference <= 1985) return true;
  return reference >= 1000 && reference <= 9999 && (reference < 1700 || reference > 2099);
}

function pre1986Reference(value: string): boolean {
  if (/\b\d{2,3}\.\d{3}\b/.test(value)) return true;
  for (const match of value.matchAll(/\b(?:ref(?:erence)?|réf)\.?\s*#?\s*(\d{3,5})\b/gi)) {
    if (labeledRefIsVintage(Number(match[1]))) return true;
  }
  for (const match of value.matchAll(/\b(\d{4})\b/g)) {
    const reference = Number(match[1]);
    if (reference >= 1700 && reference <= 2099) continue;
    return true;
  }
  return false;
}

function allowedHost(sourceUrl: string | null | undefined): boolean {
  if (!sourceUrl) return false;
  try {
    return HOSTS.has(new URL(sourceUrl).hostname.replace(/^www\./, ''));
  } catch {
    return false;
  }
}

export function textSaysModern(title: string, text?: string | null): boolean {
  return /\b(?:20[0-2]0s|2000's|2010's|2020's)\b/i.test(`${title}\n${text ?? ''}`);
}

function labeledYear(value: string): number | null {
  const match = value.match(/^Year:\s*((?:1[7-9]\d{2}|20\d{2}))\s*$/m);
  return match ? Number(match[1]) : null;
}

function saysQuartz(value: string): boolean {
  const movement = value.match(/^Movement:\s*(.+)$/m)?.[1];
  const target = movement ?? value;
  return /\bquartz\b/i.test(target) || target.includes('クォーツ') || target.includes('クオーツ');
}

export function quartzHold(input: AgeInput): boolean {
  const value = blob(input);
  if (!saysQuartz(value)) return false;
  const year = typeof input.year === 'number' && Number.isFinite(input.year) ? input.year : labeledYear(value);
  if (year != null) return year >= 1980;
  return !yearBefore1980(value) && !decadeBefore1980(value);
}

export function undatedHold(input: AgeInput): boolean {
  if (typeof input.year === 'number' && Number.isFinite(input.year)) return false;
  if (allowedHost(input.sourceUrl)) return false;
  const value = blob(input);
  if (statedYear(value)) return false;
  if (decade(value)) return false;
  if (circa(value)) return false;
  if (/\bnos\b/i.test(value)) return false;
  if (pre1986Reference(value)) return false;
  return true;
}
