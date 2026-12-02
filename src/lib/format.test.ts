import assert from 'node:assert/strict';
import test from 'node:test';

import {
  formatMovement,
  formatName,
  formatPrice,
  formatSpecs,
  formatStated,
  formatTitle,
} from './format.ts';
import { formatCents } from './money.ts';

test('null-like listing text is missing on the card and the listing page', () => {
  const card = {
    brand: 'null',
    model: 'NULL',
    reference: 'null',
    caliber: '/null',
    condition: 'Null',
    case_size_mm: 36,
    winding: 'manual' as const,
    year: 1968,
  };

  assert.equal(formatName(card), '');
  assert.equal(formatTitle(card), 'Unknown watch, 1968');
  assert.equal(formatTitle({ ...card, title: 'Sigma Dial Wide Hat', year: null }), 'Sigma Dial Wide Hat');
  assert.equal(formatName({ brand: 'Rolex', model: 'null' }), 'Rolex');
  assert.equal(formatSpecs(card), '36 mm');
  assert.equal(formatSpecs({ reference: '1601', case_size_mm: 36 }), '1601 · 36 mm');
  assert.equal(formatMovement(card), 'Manual');
  assert.equal(formatMovement({ winding: null, caliber: 'null' }), null);
  assert.equal(formatMovement({ winding: 'manual', caliber: 'Cal. 1570' }), 'Manual · Cal. 1570');
  assert.equal(formatStated('null'), 'Not stated');
  assert.equal(formatStated('Null'), 'Not stated');
  assert.equal(formatStated('.'), 'Not stated');
  assert.equal(formatStated('/'), 'Not stated');
  assert.equal(formatStated(null), 'Not stated');
  assert.equal(formatStated('Light wear'), 'Light wear');
});

test('a yen listing uses the same hundredths as every other currency', () => {
  assert.equal(formatPrice({ price_cents: 12_800_000, currency: 'JPY' }), '¥128,000');
  assert.equal(formatCents(12_800_000, 'JPY'), '128000.00 JPY');
  assert.equal(formatPrice({ price_cents: 1_599_500, currency: 'USD' }), '$15,995');
  assert.equal(formatCents(1_599_500), '$15,995.00');
});
