import assert from 'node:assert/strict';
import test from 'node:test';

import { RANK, emptyTaste, scoreWatch, tasteWeights } from '../src/data/rank.ts';
import { matchesListing } from '../src/features/filters/match.ts';
import { NO_FILTERS } from '../src/features/filters/types.ts';
import { buyerNativePrice, buyerUsdCents, formatBuyerPrice } from '../src/lib/format.ts';
import { FRANKFURTER_URL, parseFrankfurter, usdCentsFromRate } from './fx-rates.mjs';

const QUOTE = {
  base: 'USD',
  date: '2026-12-01',
  rates: { EUR: 0.92, JPY: 150, GBP: 0.79, BAD: 0, nope: 1 },
};

function card(overrides = {}) {
  return {
    brand: 'Omega',
    brand_key: 'omega',
    model: 'Speedmaster',
    reference: '145.022',
    dealer_id: 'shop',
    style: 'chronograph',
    case_material: 'steel',
    winding: 'manual',
    complications: [],
    price_cents: 500_000,
    currency: 'USD',
    price_usd_cents: 500_000,
    case_size_mm: 36,
    year: 1968,
    ...overrides,
  };
}

function filters(prices) {
  return { ...NO_FILTERS, prices };
}

test('Frankfurter quotes become dollars per one unit of the shop currency', () => {
  assert.equal(FRANKFURTER_URL, 'https://api.frankfurter.app/latest?from=USD');
  const parsed = parseFrankfurter(QUOTE);
  assert.equal(parsed.date, '2026-12-01');
  const byCode = new Map(parsed.rows.map((row) => [row.currency, row]));
  assert.equal(byCode.get('EUR').usd_per_unit, 1 / 0.92);
  assert.equal(byCode.get('JPY').usd_per_unit, 1 / 150);
  assert.equal(byCode.get('GBP').usd_per_unit, 1 / 0.79);
  assert.equal(byCode.get('EUR').fetched_on, '2026-12-01');
  assert.equal(byCode.has('BAD'), false);
  assert.equal(byCode.has('nope'), false);
});

test('a non-USD base, a bad rate, and a non-object rates field produce no rows', () => {
  assert.equal(parseFrankfurter({ ...QUOTE, base: 'EUR' }), null);
  assert.equal(parseFrankfurter({ base: 'USD', date: '2026-12-01', rates: { EUR: 0 } }), null);
  assert.equal(parseFrankfurter({ base: 'USD', date: '2026-12-01', rates: { EUR: -1 } }), null);
  assert.equal(parseFrankfurter({ ...QUOTE, rates: null }), null);
  assert.equal(parseFrankfurter({ ...QUOTE, rates: [] }), null);
  assert.equal(parseFrankfurter({ ...QUOTE, date: '' }), null);
  assert.equal(parseFrankfurter({ base: 'USD', rates: QUOTE.rates }), null);
});

test('dollar cents are the rounded product of the price and dollars per unit', () => {
  assert.equal(usdCentsFromRate(1_000_000, 1.08), 1_080_000);
  assert.equal(usdCentsFromRate(150_000_000, 1 / 150), 1_000_000);
  assert.equal(usdCentsFromRate(500_000, 1), 500_000);
  assert.equal(usdCentsFromRate(500_000, null), null);
  assert.equal(usdCentsFromRate(null, 1.08), null);
});

test('a buyer sees dollars, and the shop price when no rate exists', () => {
  assert.equal(buyerUsdCents(card()), 500_000);
  assert.equal(formatBuyerPrice(card()), '$5,000');
  assert.equal(buyerNativePrice(card()), null);
  assert.equal(buyerUsdCents(card({ currency: ' usd ', price_usd_cents: null })), 500_000);
  assert.equal(buyerUsdCents(card({ price_cents: null, price_usd_cents: null, currency: null })), null);
  assert.equal(formatBuyerPrice(card({ price_cents: null, price_usd_cents: null })), 'Price on request');

  const euro = card({ price_cents: 1_000_000, currency: 'EUR', price_usd_cents: 1_080_000 });
  assert.equal(buyerUsdCents(euro), 1_080_000);
  assert.equal(formatBuyerPrice(euro), '$10,800');
  assert.equal(buyerNativePrice(euro), '€10,000');

  const unrated = card({ price_cents: 1_000_000, currency: 'EUR', price_usd_cents: null });
  assert.equal(buyerUsdCents(unrated), null);
  assert.equal(formatBuyerPrice(unrated), '€10,000');
  assert.equal(buyerNativePrice(unrated), null);
});

test('a price filter compares dollars, and skips a foreign price with no rate', () => {
  const yen = card({ price_cents: 20_000_000, currency: 'JPY', price_usd_cents: 1_300_000 });
  assert.equal(matchesListing(yen, filters([{ min: 500_000, max: 1_500_000 }])), true);
  assert.equal(matchesListing(yen, filters([{ min: 1_500_000, max: 5_000_000 }])), false);
  const unrated = card({ price_cents: 20_000_000, currency: 'JPY', price_usd_cents: null });
  assert.equal(matchesListing(unrated, filters([{ min: 500_000, max: 1_500_000 }])), false);
  assert.equal(matchesListing(unrated, filters([{ min: 15_000_000, max: 25_000_000 }])), false);
  assert.equal(
    matchesListing(card({ price_cents: 400_000, currency: 'USD', price_usd_cents: null }), filters([{ min: null, max: 500_000 }])),
    true,
  );
});

test('a yen watch scores in the dollar mid band and still counts as priced', () => {
  const now = Date.parse('2026-12-01T00:00:00.000Z');
  const yen = {
    id: 'yen',
    brandKey: 'seiko',
    style: null,
    priceCents: 20_000_000,
    priceUsdCents: 1_300_000,
    currency: 'JPY',
    createdAtMs: now - 40 * 86_400_000,
    dealerId: 'shop',
    photoCount: 0,
  };
  const weights = tasteWeights({
    ...emptyTaste(),
    events: [{ kind: 'save', listingId: 'yen', at: 1 }],
    watched: new Map([['yen', yen]]),
  });
  assert.equal(weights.band.get('mid'), RANK.saveFacet);
  assert.equal(weights.band.has('high'), false);

  const plain = tasteWeights(emptyTaste());
  assert.equal(scoreWatch(yen, plain, new Set(), now), RANK.price + RANK.quarter);

  const trained = scoreWatch(yen, weights, new Set(), now);
  assert.equal(trained, RANK.save + RANK.saveFacet + RANK.price + RANK.quarter);

  const unrated = scoreWatch({ ...yen, priceUsdCents: null }, weights, new Set(), now);
  assert.equal(unrated, RANK.save + RANK.price + RANK.quarter);
});
