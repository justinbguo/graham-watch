import assert from 'node:assert/strict';
import test from 'node:test';

import { formatBuyerPrice, statedText } from './format.ts';

test('null-like listing text is missing on the card', () => {
  assert.equal(statedText('null'), null);
  assert.equal(statedText('NULL'), null);
  assert.equal(statedText('/null'), null);
  assert.equal(statedText('.'), null);
  assert.equal(statedText('/'), null);
  assert.equal(statedText('  '), null);
  assert.equal(statedText(null), null);
  assert.equal(statedText(' 145.022 '), '145.022');
});

test('a yen listing uses the same hundredths as every other currency', () => {
  assert.equal(formatBuyerPrice({ price_cents: 12_800_000, currency: 'JPY', price_usd_cents: null }), '¥128,000');
  assert.equal(formatBuyerPrice({ price_cents: 1_599_500, currency: 'USD', price_usd_cents: 1_599_500 }), '$15,995');
});

test('an SGD listing shows dollars when a rate exists and the shop price otherwise', () => {
  assert.equal(formatBuyerPrice({ price_cents: 399_000, currency: 'SGD', price_usd_cents: 306_664 }), '$3,067');
  assert.equal(formatBuyerPrice({ price_cents: 399_000, currency: 'SGD', price_usd_cents: null }), 'SGD\u00a03,990');
});

test('an unrecognized currency code falls back without throwing', () => {
  assert.equal(formatBuyerPrice({ price_cents: 450_000, currency: 'US$', price_usd_cents: null }), 'US$ 4,500');
});
