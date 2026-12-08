import type { SourceItem } from './source.ts';

export const HOLD_REASONS = ['strap', 'accessory', 'clock', 'not_a_watch'] as const;

export type HoldReason = (typeof HOLD_REASONS)[number];

export type CatalogueFields = {
  title: string;
  text: string;
  productType: string | null;
  tags: string[];
  vendor: string | null;
  sourceUrl?: string;
};

export type CatalogueRule = {
  id: string;
  reason: HoldReason;
  /**
   * A switched-off rule is ignored. It must not stop the list: pocket-watch
   * rules sit after the pendant and stopwatch rules, and those two are off.
   * Returning "this is a watch" from an off rule published pocket watches
   * whose title also said pendant or lapel, while clocks (checked before
   * this list) and bracelets (checked after it) still held.
   */
  enabled: boolean;
  matches: (fields: CatalogueFields) => boolean;
};

export type CatalogueDecision =
  | { decision: 'watch' }
  | { decision: 'hold'; reason: HoldReason; rule: string };

const CLOCK_TYPE = /\bclocks?\b/i;
const ACCESSORY_TYPE =
  /\b(tools?|winders?|boxes|cases?|trays?|accessor\w*|pouches?|rolls?|cuff\s*links?)\b/i;
const STRAP_TYPE = /\b(straps?|bands?|bracelets?|buckles?|clasps?|natos?|two[\s-]?piece)\b/i;

export function catalogueTypeLeaf(productType: string | null): string {
  if (!productType) return '';
  const parts = productType.split(/\s*(?:>|\/)\s*/).filter((part) => part.trim());
  return (parts[parts.length - 1] ?? '').trim();
}

const STRAP_TAG = new Set(['strap', 'straps', 'watch strap', 'bracelet', 'bracelets']);
const ACCESSORY_TAG = new Set([
  'tool',
  'tools',
  'accessory',
  'accessories',
  'winder',
  'winders',
  'tray',
  'trays',
  'hat',
  'hats',
]);

function fold(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
}

function hasYearOrReference(title: string): boolean {
  return /\b(?:19|20)\d{2}\b/.test(title) || /\b\d{4,6}\b/.test(title);
}

const WATCH_SHAPED: RegExp[] = [
  /\bpuzzle\s+bracelet\b/i,
  /\b56059\s*ba\b/i,
  /\broyal\s+oak\b/i,
  /\bintegrated\s+bracelet\b/i,
  /\bbuben\b[\s\S]{0,40}\b(?:zorweg|the one)\b/i,
  /\b(?:zorweg|the one)\b[\s\S]{0,40}\bbuben\b/i,
  /\b(?:on|with|fitted with|attached to|comes with|including|having)\b(?:\s+\w+){0,6}\s+(?:an?\s+|the\s+)?(?:leather\s+|oyster\s+|jubilee\s+|president(?:ial)?\s+|integrated\s+)?(?:bracelets?|straps?|bands?)\b/i,
];

function watchShaped(title: string, text: string): boolean {
  const blob = `${title}\n${text}`;
  if (WATCH_SHAPED.some((pattern) => pattern.test(blob))) return true;
  return /\bbox(?:es)?\b/i.test(blob) && /\bpapers?\b/i.test(blob);
}

function mentionsClock(value: string): boolean {
  return CLOCK_TYPE.test(value.replace(/o['’]clock/gi, ' '));
}

function catalogueCategories(productType: string | null): string[] {
  if (!productType?.trim()) return [];
  const trimmed = productType.trim();
  if (trimmed.includes('>') || trimmed.includes('/')) {
    const leaf = catalogueTypeLeaf(trimmed);
    return leaf ? [leaf] : [];
  }
  return trimmed.split(/\s*,\s*/).map((part) => part.trim()).filter(Boolean);
}

function clockSignal(title: string, productType: string | null, tags: string[]): boolean {
  if (mentionsClock(title)) return true;
  if (catalogueCategories(productType).some((part) => mentionsClock(part) && !/\bwatches?\b/i.test(part))) {
    return true;
  }
  return tags.some((tag) => fold(tag) === 'clock' || fold(tag) === 'clocks');
}

function accessoryTitle(title: string): boolean {
  if (/\btrays?\b/i.test(title)) return true;
  if (/\bwinders?\b/i.test(title)) return true;
  if (/\btools?\b/i.test(title) && !/\bwatches?\b/i.test(title)) return true;
  if (/\bwatch\s+box(?:es)?\b/i.test(title) && !/\bpapers?\b/i.test(title)) return true;
  // Apparel sold next to the watches: "Theo & Harris Cap", "GMT Hands Shirt".
  // A bare "Cap" is a strap end (product type Nato), so that title stays a strap.
  // "capsule" and "captain" are not the word cap.
  if (/\bgift\s+cards?\b/i.test(title)) return true;
  if (/\b(?:t-?shirts?|shirts?|hoodies?|sweatshirts?|beanies?|apparel)\b/i.test(title)) return true;
  if (/\bhats?\b/i.test(title) && !/\btop\s+hats?\b/i.test(title)) return true;
  if (!/^\s*caps?\s*$/i.test(title) && /\bcaps?\b/i.test(title)) return true;
  return false;
}

function namesTimepiece(value: string): boolean {
  return (
    /\b(?:wrist\s*)?watch(?:es)?\b/i.test(value) ||
    /\btimepieces?\b/i.test(value) ||
    /\bstop\s*-?\s*watch(?!ing)/i.test(value)
  );
}

function advertisementTitle(title: string): boolean {
  if (/\b(?:advertisements?|adverts?)\b/i.test(title)) return true;
  const bare = title.trim().replace(/^['"“”‘’]+|['"“”‘’]+$/g, '').trim();
  if (/^ads?\b/i.test(bare)) return true;
  if (/\bads?$/i.test(bare)) return true;
  return false;
}

function jewelryTitle(title: string, text = ''): boolean {
  if (/watch|timepiece/i.test(`${title}\n${text}`) || dialNamedInTitle(title)) return false;
  const cleaned = title.replace(
    /\b(?:chapter|bezel|tension|rehaut|spring|seal|gasket)\s+rings?\b/gi,
    ' ',
  );
  if (/\b(?:necklaces?|earrings?|lockets?|bangles?|brooches?|cuff\s*links?|pendants?|solitaires?)\b/i.test(cleaned)) {
    return true;
  }
  if (/\bweddings?\s+(?:rings?|bands?|sets?)\b/i.test(cleaned)) return true;
  if (/\b(?:diamond|platinum|gold)\b[^.\n]{0,48}\b(?:rings?|bands?)\b/i.test(cleaned)) return true;
  return /\brings?\b/i.test(cleaned);
}

function collectibleTitle(title: string): boolean {
  if (namesTimepiece(title)) return false;
  if (
    /\bsculptures?\b/i.test(title) &&
    /\b(?:desktop|pewter|bronze|hand-?painted|resin|ceramic|marble)\b/i.test(title)
  ) {
    return true;
  }
  return /\b(?:mugs?|statues?|figurines?|torches?|flashlights?|maglites?|bookends?|vases?|lighters?|cake\s+toppers?)\b/i.test(title);
}

/**
 * Keystone files jewelry under product type Watches and puts `(Objet)` in the
 * title.
 */
function objetAccessory(title: string): boolean {
  if (!/\(\s*objet\s*\)/i.test(title)) return false;
  return !/\bwatch(?:es)?\b/i.test(title);
}

function watchNamedInTitle(title: string): boolean {
  return /\bwatch(?:es)?\b/i.test(title) && !/\bwatch\s+straps?\b/i.test(title);
}

function dialNamedInTitle(title: string): boolean {
  return /\bdial\b/i.test(title);
}

function subNamedInTitle(title: string): boolean {
  return /\bsub\b/i.test(title);
}

function strapTitle(title: string): boolean {
  if (/\bbuckles?\b/i.test(title) && title.length <= 40 && !hasYearOrReference(title)) return true;
  if (watchNamedInTitle(title) || dialNamedInTitle(title) || subNamedInTitle(title)) return false;
  if (/\bstraps?\b/i.test(title)) return !strapWordDescribesWatch(title);
  if (/\b(?:oyster|jubilee|president(?:ial)?)\b.{0,24}\bbracelets?\b/i.test(title)) return true;
  if (/\bbracelets?\b/i.test(title) && /\b\d+\s*mm\b/i.test(title)) return true;
  if (/\bheavy\s+bracelets?\b/i.test(title)) return true;
  if (/\bbark\s+finish\s+bracelets?\b/i.test(title)) return true;
  if (/\b(?:rose|white|yellow)\s+gold\s+bracelets?\s*$/i.test(title)) return true;
  if (!/\bon\b/i.test(title) && /\b(?:stretch\s+rivets?|end\s+links?)\b/i.test(title)) return true;
  return false;
}

function strapWordDescribesWatch(title: string): boolean {
  if (/\b(?:on|original|included)\s+straps?\b/i.test(title)) return true;
  if (/\bwith\b(?:\s+\w+){0,5}\s+straps?\b/i.test(title)) return true;
  const color = title.match(
    /\b(?:red|green|blue|brown|grey|gray|black|navy|white|tan|pink|orange|yellow)\s+straps?\b/i,
  );
  if (!color || color.index == null) return false;
  const before = title.slice(0, color.index).trim().split(/\s+/).filter(Boolean);
  return before.length >= 2;
}

function pocketTitle(title: string): boolean {
  return /\bpocket\s*watch/i.test(title) || /\bpocketwatch/i.test(title) || title.includes('懐中時計');
}

function pocketPath(sourceUrl: string | undefined): boolean {
  if (!sourceUrl) return false;
  let path = sourceUrl;
  try {
    path = new URL(sourceUrl).pathname;
  } catch {
    path = sourceUrl;
  }
  const folded = path.toLowerCase();
  return (
    folded.includes('/pocket-watches') ||
    folded.includes('pocket-watch') ||
    folded.includes('pocketwatch')
  );
}

function watchAnatomy(value: string): boolean {
  const stripped = value.replace(/\bwatch\s+straps?\b/gi, ' ');
  return /\b(?:dials?|cadrans?|movements?|mouvements?|calib(?:er|re)s?|bezels?|crowns?|crystals?|automatics?|chronographs?|timepieces?|wristwatch(?:es)?|watch(?:es)?|bo[iî]tiers?)\b/i.test(
    stripped,
  );
}

function strapNoun(value: string): boolean {
  const stripped = value
    .replace(/\bstrapped\b/gi, ' ')
    .replace(/\bstrapping\b/gi, ' ')
    .replace(/\bstrap\b(?=\s+(?:an?|the|his|her|their|its|him|it|me|you|them|on|to|into|up)\b)/gi, ' ');
  return /\b(?:straps?|bracelets?|bands?)\b/i.test(stripped);
}

const WORN_ON = /\b(?:on|with|fitted with|attached to|comes with|including|having|original)\b(?:\s+\w+){0,8}\s+(?:an?\s+|the\s+)?(?:\w+\s+){0,3}(?:bracelets?|straps?|bands?)\b/i;

function strapConstruction(title: string, text: string): boolean {
  if (hasYearOrReference(title)) return false;
  if (watchNamedInTitle(title) || dialNamedInTitle(title) || subNamedInTitle(title)) return false;
  if (strapWordDescribesWatch(title)) return false;
  const blob = `${title}\n${text}`;
  if (!strapNoun(blob)) return false;
  if (/\b\d{2,3}\s*\/\s*\d{2,3}\s*mm\b/i.test(blob)) return true;
  if (strapNoun(title)) return false;
  if (WORN_ON.test(text) || watchAnatomy(text)) return false;
  return strapNoun(text);
}

function tagReason(tags: string[], title: string): HoldReason | null {
  if (hasYearOrReference(title)) return null;
  for (const tag of tags) {
    const name = fold(tag);
    if (STRAP_TAG.has(name)) return 'strap';
    if (ACCESSORY_TAG.has(name)) return 'accessory';
  }
  return null;
}

function hold(reason: HoldReason, rule: string): CatalogueDecision {
  return { decision: 'hold', reason, rule };
}

export const CATALOGUE_RULES: readonly CatalogueRule[] = [
  {
    id: 'pendant-lapel-brooch',
    reason: 'not_a_watch',
    enabled: false,
    matches: ({ title }) =>
      /\b(?:pendant|lapel|brooch|sautoir)\b/i.test(title) || /\bcufflink\s+watch\b/i.test(title),
  },
  {
    id: 'handheld-stopwatch',
    reason: 'not_a_watch',
    enabled: false,
    matches: ({ title }) => /\bstop\s*-?\s*watch(?!ing)/i.test(title) && !pocketTitle(title),
  },
  {
    id: 'money-clip',
    reason: 'not_a_watch',
    enabled: true,
    matches: ({ title }) => /\bmoney\s*-?\s*clips?\b/i.test(title),
  },
  {
    id: 'empty-case',
    reason: 'not_a_watch',
    enabled: true,
    matches: ({ title }) =>
      /\bcase\s+for\s+key\b/i.test(title) || /\bpocket\s*watch\s+cases?\b/i.test(title),
  },
  {
    id: 'movement-only',
    reason: 'not_a_watch',
    enabled: true,
    matches: ({ title, text }) => /\bmovement\s+only\b/i.test(`${title}\n${text}`),
  },
  {
    id: 'spare-part',
    reason: 'not_a_watch',
    enabled: true,
    matches: ({ title }) =>
      /\bersatzteil/i.test(title) ||
      (/\buhrwerk\b/i.test(title) && !/\b(?:herren|damen|armband)uhr\b/i.test(title)),
  },
  {
    id: 'hand-set',
    reason: 'accessory',
    enabled: true,
    matches: ({ title }) =>
      /\bzeigersatz\b/i.test(title) ||
      /\bhandsatz\b/i.test(title) ||
      /\bhand sets?\b/i.test(title) ||
      /\bset of hands\b/i.test(title),
  },
  {
    id: 'pocket-type',
    reason: 'not_a_watch',
    enabled: true,
    matches: ({ productType }) =>
      Boolean(productType && /\bpocket\s*watch/i.test(productType)),
  },
  {
    id: 'pocket-url',
    reason: 'not_a_watch',
    enabled: true,
    matches: ({ sourceUrl }) => pocketPath(sourceUrl),
  },
  {
    id: 'pocket-title',
    reason: 'not_a_watch',
    enabled: true,
    matches: ({ title }) => pocketTitle(title),
  },
];

function holdFromRules(fields: CatalogueFields): CatalogueDecision | null {
  for (const rule of CATALOGUE_RULES) {
    if (!rule.enabled) continue;
    if (!rule.matches(fields)) continue;
    return hold(rule.reason, rule.id);
  }
  return null;
}

function holdFromTitle(title: string, text = ''): CatalogueDecision | null {
  if (advertisementTitle(title)) return hold('not_a_watch', 'advertisement-title');
  if (objetAccessory(title)) return hold('accessory', 'objet-title');
  if (jewelryTitle(title, text)) return hold('accessory', 'jewelry-title');
  if (collectibleTitle(title)) return hold('not_a_watch', 'collectible-title');
  if (accessoryTitle(title)) return hold('accessory', 'accessory-title');
  if (strapTitle(title)) return hold('strap', 'strap-title');
  return null;
}

const JEWELRY_CATEGORY =
  /\b(?:jewel(?:ry|lery)|engagement|earrings?|necklaces?|lockets?|bangles?|pendants?|cuff\s*links?|brooches?|rings?)\b/i;
const COLLECTIBLE_CATEGORY =
  /\b(?:collectibles?|mugs?|statues?|figurines?|torches?|flashlights?|maglites?|ads?|advertisements?|adverts?)\b/i;

function holdFromCategory(part: string): CatalogueDecision | null {
  if (mentionsClock(part) && !/\bwatches?\b/i.test(part)) return hold('clock', 'clock-type');
  if (/\bwatches?\b/i.test(part) && !STRAP_TYPE.test(part)) return null;
  if (JEWELRY_CATEGORY.test(part) && !/\b(?:chapter|bezel|tension|rehaut|spring|seal)\s+rings?\b/i.test(part)) {
    return hold('accessory', 'jewelry-type');
  }
  if (COLLECTIBLE_CATEGORY.test(part)) return hold('not_a_watch', 'collectible-type');
  if (ACCESSORY_TYPE.test(part)) return hold('accessory', 'accessory-type');
  if (STRAP_TYPE.test(part)) return hold('strap', 'strap-type');
  return null;
}

function holdFromTypeLeaf(productType: string | null): CatalogueDecision | null {
  for (const part of catalogueCategories(productType)) {
    const decided = holdFromCategory(part);
    if (decided) return decided;
  }
  return null;
}

export function classifyCatalogueItem(fields: CatalogueFields): CatalogueDecision {
  const title = fields.title ?? '';
  const text = fields.text ?? '';
  const productType = fields.productType;
  const tags = fields.tags ?? [];
  const vendor = fields.vendor;

  if (clockSignal(title, productType, tags)) return hold('clock', 'clock');

  const ruled = holdFromRules(fields);
  if (ruled) return ruled;

  const titled = holdFromTitle(title, text);
  if (titled) return titled;
  if (watchShaped(title, text)) return { decision: 'watch' };
  const typed = holdFromTypeLeaf(productType);
  if (typed) return typed;

  const vendorName = vendor ? fold(vendor) : '';
  if (
    vendorName === 'wis straps' &&
    /\b(?:straps?|bracelets?|bands?)\b/i.test(`${title}\n${text}`)
  ) {
    return hold('strap', 'wis-straps');
  }
  if (strapConstruction(title, text)) return hold('strap', 'strap-construction');

  const tagged = tagReason(tags, title);
  if (tagged) return hold(tagged, `tag-${tagged}`);

  return { decision: 'watch' };
}

export function fieldsFromSourceItem(item: SourceItem): CatalogueFields {
  return {
    title: item.title,
    text: item.text,
    productType: item.meta?.productType ?? null,
    tags: item.meta?.tags ?? [],
    vendor: item.meta?.vendor ?? null,
    sourceUrl: item.sourceUrl,
  };
}

export function holdLabel(reason: HoldReason): string {
  return `held: ${reason}`;
}
