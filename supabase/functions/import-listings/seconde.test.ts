import { assertEquals } from 'jsr:@std/assert@1';

import strap from './fixtures/seconde/bracelet-lezard-noir.json' with { type: 'json' };
import watch from './fixtures/seconde/zodiac-irak.json' with { type: 'json' };
import { mapProduct } from './shopify.ts';
import type { Json } from './source.ts';

const ORIGIN = 'https://seconde-vintage.com';

function read(product: Json) {
  const mapped = mapProduct(product, ORIGIN, 'EUR', 'Seconde Vintage');
  if (!('item' in mapped)) throw new Error('expected a catalogue item');
  return mapped.item;
}

Deno.test('a Seconde watch whose spec names its bracelet is a watch', () => {
  const item = read(watch);
  assertEquals(item.title, 'La Tocante Zodiac Irak');
  assertEquals(item.holdReason, undefined);
  assertEquals(item.priceCents, 44999);
});

Deno.test('a Seconde bracelet that mentions montres stays a strap', () => {
  const item = read(strap);
  assertEquals(item.title, 'Bracelet Cuir Lézard Noir');
  assertEquals(item.holdReason, 'strap');
});
