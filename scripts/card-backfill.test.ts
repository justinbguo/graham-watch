import { assertEquals } from 'jsr:@std/assert@1';

import { cardBackfillRefusal } from './card-backfill.ts';

const HOSTED = 'https://hbxgxtbtefpyutyqafoi.supabase.co';
const LOCAL = 'http://127.0.0.1:54321';

Deno.test('a dry run writes nowhere', () => {
  assertEquals(cardBackfillRefusal(HOSTED, { write: false, hosted: false }), null);
  assertEquals(cardBackfillRefusal(LOCAL, { write: false, hosted: false }), null);
});

Deno.test('a write stays on localhost unless the hosted flag is set', () => {
  assertEquals(cardBackfillRefusal(LOCAL, { write: true, hosted: false }), null);
  assertEquals(cardBackfillRefusal(HOSTED, { write: true, hosted: false })?.includes('hosted project'), true);
  assertEquals(cardBackfillRefusal('https://other.supabase.co', { write: true, hosted: false })?.includes('localhost'), true);
  assertEquals(cardBackfillRefusal(HOSTED, { write: true, hosted: true }), null);
});
