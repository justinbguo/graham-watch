import assert from 'node:assert/strict';
import test from 'node:test';

import { buyerUsdCents, formatBuyerPrice } from '../src/lib/format.ts';
import { FRANKFURTER_URL, parseFrankfurter, usdCentsFromRate } from './fx-rates.mjs';

const QUOTE = {
  base: 'USD',
  date: '2026-12-01',
  rates: { EUR: 0.92, JPY: 150, GBP: 0.79, CHF: 0.88, SGD: 1.3, BAD: 0, nope: 1 },
};

function card(overrides = {}) {
  return {
    price_cents: 500_000,
    currency: 'USD',
    price_usd_cents: 500_000,
    ...overrides,
  };
}

test('Frankfurter quotes become dollars per one unit of the shop currency', () => {
  assert.equal(FRANKFURTER_URL, 'https://api.frankfurter.app/latest?from=USD');
  const parsed = parseFrankfurter(QUOTE);
  assert.equal(parsed.date, '2026-12-01');
  const byCode = new Map(parsed.rows.map((row) => [row.currency, row]));
  assert.equal(byCode.get('EUR').usd_per_unit, 1 / 0.92);
  assert.equal(byCode.get('JPY').usd_per_unit, 1 / 150);
  assert.equal(byCode.get('GBP').usd_per_unit, 1 / 0.79);
  assert.equal(byCode.get('CHF').usd_per_unit, 1 / 0.88);
  assert.equal(byCode.get('SGD').usd_per_unit, 1 / 1.3);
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
  assert.equal(usdCentsFromRate(10_300_000, 1 / 1.3), 7_923_077);
  assert.equal(usdCentsFromRate(500_000, 1), 500_000);
  assert.equal(usdCentsFromRate(500_000, null), null);
  assert.equal(usdCentsFromRate(null, 1.08), null);
});

test('a buyer sees dollars, and the shop price when no rate exists', () => {
  assert.equal(buyerUsdCents(card()), 500_000);
  assert.equal(formatBuyerPrice(card()), '$5,000');
  assert.equal(buyerUsdCents(card({ currency: ' usd ', price_usd_cents: null })), 500_000);
  assert.equal(buyerUsdCents(card({ price_cents: null, price_usd_cents: null, currency: null })), null);
  assert.equal(formatBuyerPrice(card({ price_cents: null, price_usd_cents: null })), 'Price on request');

  const euro = card({ price_cents: 1_000_000, currency: 'EUR', price_usd_cents: 1_080_000 });
  assert.equal(buyerUsdCents(euro), 1_080_000);
  assert.equal(formatBuyerPrice(euro), '$10,800');

  const unrated = card({ price_cents: 1_000_000, currency: 'EUR', price_usd_cents: null });
  assert.equal(buyerUsdCents(unrated), null);
  assert.equal(formatBuyerPrice(unrated), '€10,000');

  const sgd = card({ price_cents: 10_300_000, currency: 'SGD', price_usd_cents: 7_923_077 });
  assert.equal(buyerUsdCents(sgd), 7_923_077);
  assert.equal(formatBuyerPrice(sgd), '$79,231');

  const unratedSgd = card({ price_cents: 399_000, currency: 'SGD', price_usd_cents: null });
  assert.equal(buyerUsdCents(unratedSgd), null);
  assert.equal(formatBuyerPrice(unratedSgd), 'SGD\u00a03,990');

  const chf = card({ price_cents: 880_000, currency: 'CHF', price_usd_cents: 1_000_000 });
  assert.equal(buyerUsdCents(chf), 1_000_000);
  assert.equal(formatBuyerPrice(chf), '$10,000');
});
