export type ModernInput = {
  title: string;
  brand?: string | null;
  model?: string | null;
  year?: number | null;
};

export type ModernParts = {
  year: boolean;
  name: boolean;
};

const MAX_TITLE_YEAR = 2026;

const PHRASES: readonly (readonly string[])[] = [
  ['tudor', 'royal'],
  ['black', 'bay'],
  ['aquis'],
  ['sub', '200'],
  ['ball', 'engineer'],
  ['aquascaphe'],
  ['bell', 'ross'],
  ['br', '03'],
  ['br03'],
  ['planet', 'ocean'],
  ['aqua', 'terra'],
  ['aquaracer'],
  ['hydroconquest'],
  ['farer'],
  ['steinhart'],
  ['baltic'],
];

function tokens(value: string): string[] {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((token) => token.length > 0);
}

function hasPhrase(haystack: readonly string[], phrase: readonly string[]): boolean {
  for (let start = 0; start <= haystack.length - phrase.length; start++) {
    let matched = true;
    for (let index = 0; index < phrase.length; index++) {
      if (haystack[start + index] !== phrase[index]) {
        matched = false;
        break;
      }
    }
    if (matched) return true;
  }
  return false;
}

function titleYear(title: string): boolean {
  const words = tokens(title);
  const years = words.filter((word) => /^20\d{2}$/.test(word)).map((word) => Number(word));
  const stated = years.filter((year) => year >= 2000 && year <= MAX_TITLE_YEAR);
  if (stated.length === 0) return false;
  if (stated.every((year) => year === 2000)) {
    const folded = words.join(' ');
    if (
      folded.includes('heuer 2000') ||
      folded.includes('2000 series') ||
      folded.includes('series 2000')
    ) {
      return false;
    }
  }
  return true;
}

function nameMatch(input: ModernInput): boolean {
  const haystack = tokens(`${input.brand ?? ''} ${input.model ?? ''} ${input.title}`);
  return PHRASES.some((phrase) => hasPhrase(haystack, phrase));
}

export function modernParts(input: ModernInput): ModernParts {
  const year =
    (typeof input.year === 'number' && Number.isFinite(input.year) && input.year >= 2000) ||
    titleYear(input.title);
  return { year, name: nameMatch(input) };
}

export function modernHold(input: ModernInput): boolean {
  const parts = modernParts(input);
  return parts.year || parts.name;
}
