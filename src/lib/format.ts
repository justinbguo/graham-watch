import type { DeckCard } from './models';

function formatMoney(cents: number, currency: string): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    maximumFractionDigits: 0,
  }).format(cents / 100);
}

export function formatPrice(card: Pick<DeckCard, 'price_cents' | 'currency'>) {
  if (card.price_cents == null) return 'Price on request';
  return formatMoney(card.price_cents, card.currency);
}

type BuyerPriced = {
  price_cents: number | null;
  currency: string | null;
  price_usd_cents: number | null;
};

function currencyCode(currency: string | null): string {
  return (currency ?? '').trim().toUpperCase();
}

export function buyerUsdCents(card: BuyerPriced): number | null {
  if (card.price_cents == null) return null;
  const code = currencyCode(card.currency);
  if (code === '' || code === 'USD') return card.price_cents;
  return card.price_usd_cents;
}

export function formatBuyerPrice(card: BuyerPriced): string {
  if (card.price_cents == null) return 'Price on request';
  const usd = buyerUsdCents(card);
  if (usd != null) return formatMoney(usd, 'USD');
  const code = currencyCode(card.currency);
  if (code === '') return 'Price on request';
  return formatPrice({ price_cents: card.price_cents, currency: code });
}

export function buyerNativePrice(card: BuyerPriced): string | null {
  const code = currencyCode(card.currency);
  if (code === '' || code === 'USD') return null;
  if (buyerUsdCents(card) == null) return null;
  return formatPrice({ price_cents: card.price_cents, currency: code });
}

type Priced = Pick<DeckCard, 'price_cents' | 'currency' | 'price_usd_cents' | 'sold_at'>;

/**
 * What a list of watches adds up to. Watches priced on request are left out and
 * counted separately, because a total quietly short by one reads as the whole
 * answer.
 *
 * A sold watch is not part of the total either. Its row shows "Sold" where the
 * price used to be, so counting it would leave a sum no visible price explains.
 */
export function totalPrice(cards: Priced[]): { total: string | null; onRequest: number } {
  const forSale = cards.filter((card) => card.sold_at == null);
  const priced = forSale.filter((card) => card.price_cents != null);
  const onRequest = forSale.length - priced.length;
  let sum = 0;
  for (const card of priced) {
    const usd = buyerUsdCents(card);
    if (usd == null) return { total: null, onRequest };
    sum += usd;
  }
  return { total: formatMoney(sum, 'USD'), onRequest };
}

type Named = {
  brand: string | null;
  model: string | null;
  title?: string | null;
};

export function statedText(value: string | null | undefined): string | null {
  if (value == null) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^\/?null$/i.test(trimmed) || /^(?:undefined|nil)$/i.test(trimmed)) return null;
  if (/^[\s./]+$/.test(trimmed)) return null;
  return trimmed;
}

export function formatName(card: Named) {
  const name = [statedText(card.brand), statedText(card.model)].filter(Boolean).join(' ');
  if (name) return name;
  return statedText(card.title) ?? '';
}

/**
 * "Omega Speedmaster Professional, 1972" — the whole name on one line, for a
 * tile, a row, or the listing headline. Maker and model are one thing said in
 * one voice; an eyebrow over a title made every brand look like a section
 * heading, and the two type sizes made a short name and a long one different
 * heights.
 *
 * The year is part of the name, not of the specification: it is the second
 * thing anyone asks about a vintage watch, and "1601 · 1968 · 36mm" made a 1968
 * Datejust look like a 2015 one.
 */
export function formatTitle(card: Named & Pick<DeckCard, 'year'>) {
  const name = formatName(card) || 'Unknown watch';
  return card.year ? `${name}, ${card.year}` : name;
}

/**
 * A tile's one spec line. Nothing is printed under a tile, so the case size
 * belongs here — unlike on a card or the listing route, where it is a row in
 * the table a few lines down and saying it twice reads as filler.
 */
export function formatSpecs(card: Pick<DeckCard, 'reference' | 'case_size_mm'>) {
  return [statedText(card.reference), formatMillimetres(card.case_size_mm)].filter(Boolean).join(' · ');
}

/** "36 mm". The space keeps the number from reading as a reference. */
export function formatMillimetres(mm: number | null): string | null {
  if (mm == null) return null;
  return `${mm} mm`;
}

/**
 * Diameter and metal are one fact: what the case is. Either may be missing
 * on its own, and a row of just "Steel" is still the case.
 */
export function formatCase(card: Pick<DeckCard, 'case_size_mm' | 'case_material'>): string | null {
  const material = card.case_material ? statedText(humanize(card.case_material)) : null;
  const value = [formatMillimetres(card.case_size_mm), material].filter(Boolean).join(' · ');
  return value || null;
}

/**
 * Winding and caliber are one fact: what the movement is. A caliber that
 * already says "manual" does not need the word again in front of it.
 */
export function formatMovement(card: Pick<DeckCard, 'winding' | 'caliber'>): string | null {
  const winding = card.winding ? statedText(humanize(card.winding)) : null;
  const caliber = statedText(card.caliber);
  if (winding && caliber && caliber.toLowerCase().includes(winding.toLowerCase())) return caliber;
  const value = [winding, caliber].filter(Boolean).join(' · ');
  return value || null;
}

/**
 * A chronograph is often both the style and the only complication. The style
 * row already said it, so the complication row keeps only what is left.
 */
export function formatComplications(
  card: Pick<DeckCard, 'style' | 'complications'>
): string | null {
  const style = card.style ? humanize(card.style).toLowerCase() : null;
  const names = card.complications
    .map((name) => statedText(humanize(name)))
    .filter((name): name is string => name != null && name.toLowerCase() !== style);
  return names.length ? names.join(', ') : null;
}

/**
 * Null means the dealer never said. That is a different fact from "no", and
 * on a vintage watch the difference is the one a buyer is trying to find.
 */
export function formatStated(value: string | null): string {
  return statedText(value) || 'Not stated';
}

export function formatBoxAndPapers(hasBox: boolean | null, hasPapers: boolean | null): string {
  if (hasBox == null && hasPapers == null) return 'Not stated';
  if (hasBox === true && hasPapers === true) return 'Box and papers';
  if (hasBox === false && hasPapers === false) return 'No box or papers';
  if (hasBox === true && hasPapers === false) return 'Box, no papers';
  if (hasBox === false && hasPapers === true) return 'Papers, no box';
  if (hasBox === true) return 'Box, papers not stated';
  if (hasBox === false) return 'No box, papers not stated';
  if (hasPapers === true) return 'Papers, box not stated';
  return 'No papers, box not stated';
}

/** Database enum to something you would say out loud: `yellow_gold` to `Yellow gold`. */
export function humanize(value: string): string {
  const words = value.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * The day a message was sent, in the words a person uses: Today, Yesterday,
 * or the weekday. After a week the weekday would be ambiguous, so it names
 * the date instead.
 */
export function formatMessageDay(iso: string, now = new Date()): string {
  const then = new Date(iso);
  const day = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  const days = Math.round((day(now) - day(then)) / 86_400_000);

  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return then.toLocaleDateString('en-US', { weekday: 'long' });
  return then.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/** Time left on a clock: "2d 4h", "5h", "12m". Null once it has passed. */
export function formatTimeLeft(iso: string, now = Date.now()): string | null {
  const left = new Date(iso).getTime() - now;
  if (left <= 0) return null;
  const days = Math.floor(left / DAY);
  const hours = Math.floor((left % DAY) / HOUR);
  if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  if (hours > 0) return `${hours}h`;
  return `${Math.max(1, Math.floor(left / MINUTE))}m`;
}

/** A deadline as a short date: "Oct 23". */
export function formatShortDate(iso: string): string {
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(new Date(iso));
}

/** Forum timestamps: "2h ago", then a date once a week has passed. */
export function formatRelativeTime(iso: string, now = Date.now()): string {
  const then = new Date(iso).getTime();
  const delta = Math.max(0, now - then);

  if (delta < MINUTE) return 'Just now';
  if (delta < HOUR) return `${Math.floor(delta / MINUTE)}m ago`;
  if (delta < DAY) return `${Math.floor(delta / HOUR)}h ago`;
  if (delta < 7 * DAY) return `${Math.floor(delta / DAY)}d ago`;

  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(then);
}
