import assert from 'node:assert/strict';
import test from 'node:test';

import { activeCount, mergeChosenFacets, NO_FILTERS, toFeedSpec, toggled } from './spec.ts';

test('no choices is no spec, so the feed sends nothing', () => {
  assert.equal(toFeedSpec(NO_FILTERS), null);
  assert.equal(activeCount(NO_FILTERS), 0);
});

test('a choice turns on, a second press turns it off', () => {
  const on = toggled(NO_FILTERS, 'eras', 'sixties');
  assert.deepEqual(on.eras, ['sixties']);
  assert.deepEqual(toggled(on, 'eras', 'sixties').eras, []);
  assert.equal(activeCount(on), 1);
});

test('price presets become inclusive bands in cents, and unknown ids are dropped', () => {
  let filters = toggled(NO_FILTERS, 'prices', 'under5k');
  filters = toggled(filters, 'prices', '15to50k');
  filters = toggled(filters, 'prices', 'not-a-band');
  assert.deepEqual(toFeedSpec(filters)?.prices, [
    { min: null, max: 500_000 },
    { min: 1_500_000, max: 5_000_000 },
  ]);
});

test('the same choices in any order are the same spec', () => {
  const a = toggled(toggled(NO_FILTERS, 'brands', 'omega'), 'brands', 'longines');
  const b = toggled(toggled(NO_FILTERS, 'brands', 'longines'), 'brands', 'omega');
  assert.deepEqual(toFeedSpec(a), toFeedSpec(b));
});

test('shops and presets travel as ids', () => {
  let filters = toggled(NO_FILTERS, 'dealers', 'shop-1');
  filters = toggled(filters, 'sizes', 'small');
  filters = toggled(filters, 'eras', 'modern');
  assert.deepEqual(toFeedSpec(filters), { dealers: ['shop-1'], sizes: ['small'], eras: ['modern'] });
});

test('chosen facets with zero matches stay visible using remembered labels', () => {
  const labels = new Map([
    ['shop-1', 'Analog Shift'],
    ['shop-2', 'Wind Vintage'],
  ]);
  const merged = mergeChosenFacets(
    [{ value: 'shop-1', label: 'Analog Shift', count: 3 }],
    ['shop-1', 'shop-2'],
    labels,
  );
  assert.deepEqual(merged, [
    { value: 'shop-1', label: 'Analog Shift', count: 3 },
    { value: 'shop-2', label: 'Wind Vintage', count: 0 },
  ]);
});
