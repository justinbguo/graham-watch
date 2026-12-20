import { assertEquals } from 'jsr:@std/assert@1';

import { setOpenAIClientForTests } from './extract.ts';
import { photosFingerprint, textFingerprint } from './hash.ts';
import { publishBatch, queuePublish } from './publish.ts';
import type { SourceItem } from './source.ts';

function watch(title: string, text = 'A wristwatch.', photoCount = 3): SourceItem {
  return {
    externalId: 'shopify:1',
    title,
    text,
    sourceUrl: 'https://shop.example/products/watch',
    photoUrls: Array.from({ length: photoCount }, (_, index) => `https://cdn.shop.example/${index + 1}.jpg`),
    priceCents: 100000,
    currency: 'USD',
    available: true,
  };
}

function client(queue: Array<Record<string, unknown>>) {
  const updates: Array<{ table: string; patch: Record<string, unknown> }> = [];
  const applies: unknown[] = [];
  const listings = [{ id: 'listing-1', status: 'hidden' }];
  const supabase = {
    updates,
    applies,
    listings,
    from(table: string) {
      const chain = {
        update(patch: Record<string, unknown>) {
          updates.push({ table, patch });
          return chain;
        },
        select() {
          return chain;
        },
        eq() {
          if (table === 'listing_photos') return Promise.resolve({ count: 3, error: null });
          return Promise.resolve({ error: null });
        },
      };
      return chain;
    },
    rpc(name: string, args?: unknown) {
      if (name === 'pending_source_items') return Promise.resolve({ data: queue, error: null });
      if (name === 'pending_source_item_count') {
        return Promise.resolve({ data: [{ pending: 0 }], error: null });
      }
      if (name === 'apply_source_item') {
        applies.push(args);
        return Promise.resolve({ data: listings[0].id, error: null });
      }
      return Promise.resolve({ data: null, error: { message: name } });
    },
  };
  return supabase;
}

async function row(
  title: string,
  fields: {
    listingId: string | null;
    year: number | null;
    text?: string;
    sourceUrl?: string;
    caseSizeMm?: number | null;
    photoCount?: number;
  }
) {
  const raw = watch(title, fields.text, fields.photoCount ?? 3);
  if (fields.sourceUrl) raw.sourceUrl = fields.sourceUrl;
  return {
    id: 'source-1',
    provider: 'shopify',
    source_url: raw.sourceUrl,
    raw,
    text_hash: 't',
    content_hash: 'c',
    extracted: {
      brand: 'Omega',
      model: 'Speedmaster',
      year: fields.year,
      case_size_mm: fields.caseSizeMm ?? null,
      price_cents: raw.priceCents,
      currency: raw.currency,
    },
    extracted_hash: await textFingerprint(raw),
    applied_hash: null,
    photos_hash: await photosFingerprint(raw.photoUrls),
    listing_id: fields.listingId,
  };
}

Deno.test('a new modern title is held and no listing is created', async () => {
  const db = client([await row('Tudor Royal 41', { listingId: null, year: null })]);
  const result = await publishBatch(db as never, db as never, 'dealer-1', 2);
  assertEquals(result.skipped, 1);
  assertEquals(result.published, 0);
  assertEquals(db.applies, []);
  assertEquals(db.updates.some((update) => update.patch.hold_reason === 'modern' && update.patch.publish === false), true);
  assertEquals(db.listings[0].status, 'hidden');
});

Deno.test('a refresh of an existing listing does not hold it or change its status', async () => {
  const db = client([await row('Tudor Royal 41', { listingId: 'listing-1', year: 2016 })]);
  const result = await publishBatch(db as never, db as never, 'dealer-1', 2);
  assertEquals(result.published, 1);
  assertEquals(result.skipped, 0);
  assertEquals(db.applies.length, 1);
  assertEquals(db.updates.some((update) => update.patch.hold_reason != null), false);
  assertEquals(db.listings[0].status, 'hidden');
});

Deno.test('a one-photo watch is published and a zero-photo watch is skipped', async () => {
  const one = client([await row('1969 Omega Speedmaster', { listingId: null, year: 1969, photoCount: 1 })]);
  const published = await publishBatch(one as never, one as never, 'dealer-1', 2);
  assertEquals(published.published, 1);
  assertEquals(published.skipped, 0);
  assertEquals(one.applies.length, 1);

  const none = client([await row('1969 Omega Speedmaster', { listingId: null, year: 1969, photoCount: 0 })]);
  const skipped = await publishBatch(none as never, none as never, 'dealer-1', 2);
  assertEquals(skipped.published, 0);
  assertEquals(skipped.skipped, 1);
  assertEquals(none.applies, []);
  assertEquals(
    none.updates.some((update) =>
      typeof update.patch.error === 'string' && update.patch.error.includes('A listing needs 1.')
    ),
    true,
  );
});

Deno.test('a new vintage watch with no year is published', async () => {
  const db = client([await row('1969 Omega Speedmaster', { listingId: null, year: null })]);
  const result = await publishBatch(db as never, db as never, 'dealer-1', 2);
  assertEquals(result.published, 1);
  assertEquals(db.applies.length, 1);
  assertEquals(db.updates.some((update) => update.patch.hold_reason === 'modern'), false);
});

Deno.test('a missing brand is held and no listing is created', async () => {
  setOpenAIClientForTests({
    fetch: async () =>
      new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ brand: 'null', model: 'null' }) } }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
  });
  try {
    const queued = await row('1969 Omega Speedmaster', { listingId: null, year: 1969 });
    queued.extracted_hash = 'stale';
    const db = client([queued]);
    const result = await publishBatch(db as never, db as never, 'dealer-1', 2);
    assertEquals(result.skipped, 1);
    assertEquals(result.published, 0);
    assertEquals(db.applies, []);
    assertEquals(
      db.updates.some((update) => update.patch.hold_reason === 'not_a_watch' && update.patch.publish === false),
      true,
    );
  } finally {
    setOpenAIClientForTests(null);
  }
});

Deno.test('a new refinished dial is held and no listing is created', async () => {
  const db = client([
    await row('1968 Omega Speedmaster', {
      listingId: null,
      year: 1968,
      text: 'The dial has been expertly refinished.',
    }),
  ]);
  const result = await publishBatch(db as never, db as never, 'dealer-1', 2);
  assertEquals(result.skipped, 1);
  assertEquals(result.published, 0);
  assertEquals(db.applies, []);
  assertEquals(
    db.updates.some((update) => update.patch.hold_reason === 'refinished_dial' && update.patch.publish === false),
    true,
  );
});

Deno.test('an original dial that was not refinished is published', async () => {
  const db = client([
    await row('1968 Omega Speedmaster', {
      listingId: null,
      year: 1968,
      text: 'original dial, not refinished',
    }),
  ]);
  const result = await publishBatch(db as never, db as never, 'dealer-1', 2);
  assertEquals(result.published, 1);
  assertEquals(db.applies.length, 1);
  assertEquals(db.updates.some((update) => update.patch.hold_reason != null), false);
});

Deno.test('a refresh of an existing refinished listing does not hold it', async () => {
  const db = client([
    await row('1968 Omega Speedmaster', {
      listingId: 'listing-1',
      year: 1968,
      text: 'The dial has been expertly refinished.',
    }),
  ]);
  const result = await publishBatch(db as never, db as never, 'dealer-1', 2);
  assertEquals(result.published, 1);
  assertEquals(result.skipped, 0);
  assertEquals(db.applies.length, 1);
  assertEquals(db.updates.some((update) => update.patch.hold_reason != null), false);
});

Deno.test('a new undated catalogue row is held and no listing is created', async () => {
  const titles = [
    'Frank Muller TransAmerica',
    'Cartier Tank Solo',
    'Cartier Ballon Bleu',
    'Longines Lindbergh GMT',
    'Chopard Mille Miglia',
    'Zenith De Luca',
    'Bulgari cuff',
    'Notebook 3-pack',
    'Breguet Classique',
    'Dunhill Centenary',
    'HMT Shakti',
    'Jorg Hysek V-King',
    'Longines Regatta',
    'Mercedes-Benz CLK',
    'Sinn',
  ];
  for (const title of titles) {
    const db = client([await row(title, { listingId: null, year: null })]);
    const result = await publishBatch(db as never, db as never, 'dealer-1', 2);
    assertEquals(result.published, 0, title);
    assertEquals(result.skipped, 1, title);
    assertEquals(db.applies, [], title);
    assertEquals(
      db.updates.some((update) => update.patch.hold_reason === 'undated' && update.patch.publish === false),
      true,
      title,
    );
  }
});

Deno.test('undated vintage evidence still publishes', async () => {
  const titles = [
    'Omega Speedmaster 1960s',
    "Wittnauer Tank 70's",
    'Patek Philippe Calatrava circa 1970',
    'Heuer Carrera NOS',
    'Rolex Submariner ref. 5513',
    'Omega Speedmaster 145.012',
  ];
  for (const title of titles) {
    const db = client([await row(title, { listingId: null, year: null })]);
    const result = await publishBatch(db as never, db as never, 'dealer-1', 2);
    assertEquals(result.published, 1, title);
    assertEquals(db.applies.length, 1, title);
    assertEquals(db.updates.some((update) => update.patch.hold_reason != null), false, title);
  }
});

Deno.test('an all-vintage dealer host publishes an undated title', async () => {
  const db = client([
    await row('Submariner', {
      listingId: null,
      year: null,
      sourceUrl: 'https://vintage.example/products/submariner',
    }),
  ]);
  const result = await publishBatch(db as never, db as never, 'dealer-1', 2);
  assertEquals(result.published, 1);
  assertEquals(db.applies.length, 1);
  assertEquals(db.updates.some((update) => update.patch.hold_reason != null), false);
});

Deno.test('quartz with an unknown year or a year of 1980 or later is held', async () => {
  const unknown = client([
    await row('Omega Speedmaster', { listingId: null, year: null, text: 'Stainless steel quartz.' }),
  ]);
  const later = client([
    await row('Omega Speedmaster', { listingId: null, year: 1986, text: 'Quartz movement.' }),
  ]);
  assertEquals((await publishBatch(unknown as never, unknown as never, 'dealer-1', 2)).skipped, 1);
  assertEquals(
    unknown.updates.some((update) => update.patch.hold_reason === 'modern' && update.patch.publish === false),
    true,
  );
  assertEquals((await publishBatch(later as never, later as never, 'dealer-1', 2)).skipped, 1);
  assertEquals(
    later.updates.some((update) => update.patch.hold_reason === 'modern' && update.patch.publish === false),
    true,
  );
});

Deno.test('a quartz watch from before 1980 still publishes', async () => {
  const db = client([
    await row('Omega Speedmaster', { listingId: null, year: 1974, text: 'Beta 21 quartz.' }),
  ]);
  const result = await publishBatch(db as never, db as never, 'dealer-1', 2);
  assertEquals(result.published, 1);
  assertEquals(db.updates.some((update) => update.patch.hold_reason != null), false);
});

Deno.test('a refresh of an undated title does not hold an existing listing', async () => {
  const db = client([await row('Cartier Tank Solo', { listingId: 'listing-1', year: null })]);
  const result = await publishBatch(db as never, db as never, 'dealer-1', 2);
  assertEquals(result.published, 1);
  assertEquals(db.updates.some((update) => update.patch.hold_reason != null), false);
});

Deno.test('a new case under 33mm is held and a 33mm case is published', async () => {
  const held = ['1968 Omega 31mm', '1968 Omega 32.5mm', '1968 Omega 32,5 mm', '1968 Omega 32x40mm'];
  for (const title of held) {
    const db = client([await row(title, { listingId: null, year: 1968 })]);
    const result = await publishBatch(db as never, db as never, 'dealer-1', 2);
    assertEquals(result.published, 0, title);
    assertEquals(result.skipped, 1, title);
    assertEquals(db.applies, [], title);
    assertEquals(
      db.updates.some((update) => update.patch.hold_reason === 'under_33mm' && update.patch.publish === false),
      true,
      title,
    );
  }

  for (const title of ['1968 Omega 33mm', '1968 Omega 34mm']) {
    const db = client([await row(title, { listingId: null, year: 1968 })]);
    const result = await publishBatch(db as never, db as never, 'dealer-1', 2);
    assertEquals(result.published, 1, title);
    assertEquals(db.applies.length, 1, title);
    assertEquals(db.updates.some((update) => update.patch.hold_reason != null), false, title);
  }

  const strapped = client([
    await row('1968 Omega 34mm', {
      listingId: null,
      year: 1968,
      text: '20mm strap, 18mm lugs, 41mm lug-to-lug',
    }),
  ]);
  assertEquals((await publishBatch(strapped as never, strapped as never, 'dealer-1', 2)).published, 1);
  assertEquals(strapped.updates.some((update) => update.patch.hold_reason != null), false);

  const extracted = client([
    await row('1968 Omega Speedmaster', { listingId: null, year: 1968, caseSizeMm: 31 }),
  ]);
  assertEquals((await publishBatch(extracted as never, extracted as never, 'dealer-1', 2)).skipped, 1);
  assertEquals(
    extracted.updates.some((update) => update.patch.hold_reason === 'under_33mm' && update.patch.publish === false),
    true,
  );

  const refresh = client([await row('1968 Omega 31mm', { listingId: 'listing-1', year: 1968 })]);
  assertEquals((await publishBatch(refresh as never, refresh as never, 'dealer-1', 2)).published, 1);
  assertEquals(refresh.updates.some((update) => update.patch.hold_reason != null), false);
});

Deno.test('a caliber millimetre does not hold a case the dealer sized at 33mm or more', async () => {
  const sized = client([
    await row('1950s Omega "30mm Caliber" rare 37mm oversize', {
      listingId: null,
      year: 1950,
      text: 'Model: 30mm Caliber\nCase size: 37.5mm',
    }),
  ]);
  assertEquals((await publishBatch(sized as never, sized as never, 'dealer-1', 2)).published, 1);
  assertEquals(sized.updates.some((update) => update.patch.hold_reason === 'under_33mm'), false);

  const bare = client([
    await row('1950s Omega "30mm Caliber"', { listingId: null, year: 1950, text: 'Caliber: 30T2' }),
  ]);
  assertEquals((await publishBatch(bare as never, bare as never, 'dealer-1', 2)).published, 1);
  assertEquals(bare.updates.some((update) => update.patch.hold_reason === 'under_33mm'), false);

  const small = client([await row('1968 Omega 30mm', { listingId: null, year: 1968 })]);
  assertEquals((await publishBatch(small as never, small as never, 'dealer-1', 2)).skipped, 1);
  assertEquals(
    small.updates.some((update) => update.patch.hold_reason === 'under_33mm' && update.patch.publish === false),
    true,
  );
});

Deno.test('a rectangular 22x38mm case is held as under 33mm', async () => {
  for (const text of ['Case size: 22x38mm', 'Case size: 38x22mm']) {
    const db = client([await row('1940s Omega rectangular', { listingId: null, year: 1940, text })]);
    const result = await publishBatch(db as never, db as never, 'dealer-1', 2);
    assertEquals(result.published, 0, text);
    assertEquals(result.skipped, 1, text);
    assertEquals(
      db.updates.some((update) => update.patch.hold_reason === 'under_33mm' && update.patch.publish === false),
      true,
      text,
    );
  }
});

Deno.test('a new watch with a known year of 2005 is held before a listing exists', async () => {
  const db = client([
    await row('1969 Omega Speedmaster', {
      listingId: null,
      year: 2005,
      text: 'Serviced in 2024. The description also says Aquis.',
    }),
  ]);
  const result = await publishBatch(db as never, db as never, 'dealer-1', 2);
  assertEquals(result.skipped, 1);
  assertEquals(result.published, 0);
  assertEquals(db.applies, []);
  assertEquals(db.updates.some((update) => update.patch.hold_reason === 'modern'), true);
});

Deno.test('queuePublish writes a shop in id lists of at most 100 and leaves errored rows alone', async () => {
  const ids = Array.from({ length: 250 }, (_, index) => `id-${index}`);
  const written: string[][] = [];
  const isNullChecks: string[] = [];
  const patches: Array<Record<string, unknown>> = [];
  const supabase = {
    from(table: string) {
      if (table !== 'source_items') throw new Error(table);
      const chain = {
        select() {
          return chain;
        },
        eq() {
          return chain;
        },
        is(column: string, value: null) {
          if (value === null) isNullChecks.push(column);
          return chain;
        },
        or(filter: string) {
          isNullChecks.push(filter);
          return chain;
        },
        order() {
          return chain;
        },
        range(from: number, to: number) {
          return Promise.resolve({
            data: ids.slice(from, to + 1).map((id) => ({ id })),
            error: null,
          });
        },
        update(patch: Record<string, unknown>) {
          patches.push(patch);
          return chain;
        },
        in(_column: string, values: string[]) {
          written.push(values);
          return Promise.resolve({ error: null });
        },
      };
      return chain;
    },
  };

  await queuePublish(supabase as never, 'dealer-1');
  const flat = written.flat();
  assertEquals(flat.length, ids.length);
  assertEquals(new Set(flat).size, ids.length);
  assertEquals(written.every((chunk) => chunk.length <= 100), true);
  assertEquals(written.length > 1, true);
  assertEquals(isNullChecks.includes('error'), true);
  assertEquals(
    isNullChecks.includes('hold_reason.is.null,and(hold_reason.eq.baseline,listing_id.is.null)'),
    true,
  );
  assertEquals(patches.every((patch) => patch.publish === true && !('error' in patch)), true);
});
