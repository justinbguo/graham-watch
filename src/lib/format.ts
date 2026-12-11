type BuyerPriced = {
  price_cents: number | null;
  currency: string | null;
  price_usd_cents: number | null;
};

function formatMoney(cents: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
      maximumFractionDigits: 0,
    }).format(cents / 100);
  } catch {
    const amount = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(cents / 100);
    return `${currency} ${amount}`;
  }
}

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
  return formatMoney(card.price_cents, code);
}

export function statedText(value: string | null | undefined): string | null {
  if (value == null) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^\/?null$/i.test(trimmed) || /^(?:undefined|nil)$/i.test(trimmed)) return null;
  if (/^[\s./]+$/.test(trimmed)) return null;
  return trimmed;
}
