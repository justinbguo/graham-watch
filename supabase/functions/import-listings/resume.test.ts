import { assertEquals } from 'jsr:@std/assert@1';

import { catalogueReadStoreMissing, freshRead, type OpenRead } from './resume.ts';

const now = Date.parse('2026-12-10T12:00:00.000Z');

function row(ageMs: number, nextPage = 4): OpenRead {
  return {
    nextPage,
    readAt: new Date(now - ageMs).toISOString(),
    found: 3,
    added: 1,
    changed: 2,
    skipped: 4,
  };
}

Deno.test('a six-day-old open read is kept', () => {
  const age = 6 * 24 * 60 * 60 * 1000;
  const open = row(age);
  open.found = 2.9;
  open.added = -4;
  const fresh = freshRead(open, now);
  assertEquals(fresh, {
    nextPage: 4,
    readAt: new Date(now - age).toISOString(),
    found: 2,
    added: 0,
    changed: 2,
    skipped: 4,
  });
});

Deno.test('an eight-day-old open read is dropped', () => {
  assertEquals(freshRead(row(8 * 24 * 60 * 60 * 1000), now), null);
  assertEquals(freshRead(null, now), null);
});

Deno.test('a future open read is dropped', () => {
  assertEquals(freshRead(row(-2 * 60 * 1000), now), null);
});

Deno.test('an open read at page 0 is dropped', () => {
  assertEquals(freshRead(row(0, 0), now), null);
});

Deno.test('a missing catalogue_reads relation is the only store error that means there is no open read', () => {
  assertEquals(catalogueReadStoreMissing({ code: 'PGRST205' }), true);
  assertEquals(catalogueReadStoreMissing({ code: '42P01' }), true);
  assertEquals(catalogueReadStoreMissing({ code: '42501' }), false);
  assertEquals(catalogueReadStoreMissing(null), false);
});
