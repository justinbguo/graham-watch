import { writeFileSync } from 'node:fs';

import { modernParts } from '../supabase/functions/import-listings/modern.ts';
import { mapProduct } from '../supabase/functions/import-listings/shopify.ts';

const ORIGIN = 'https://thewindsorjewels.com';
const PAGE_SIZE = 250;

type Count = {
  read: number;
  unavailable: number;
  otherHold: number;
  modern: number;
  modernByName: number;
  modernByYear: number;
  modernHeld: number;
  wouldPublish: number;
  modernWouldPublish: number;
};

async function pages(): Promise<unknown[]> {
  const products: unknown[] = [];
  for (let page = 1; page < 40; page++) {
    const url = new URL('/products.json', ORIGIN);
    url.searchParams.set('limit', String(PAGE_SIZE));
    if (page > 1) url.searchParams.set('page', String(page));
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Windsor catalogue read failed (${response.status}).`);
    const body = (await response.json()) as { products?: unknown[] };
    const batch = body.products ?? [];
    products.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }
  return products;
}

async function shopName(): Promise<string | null> {
  const response = await fetch(new URL('/meta.json', ORIGIN));
  if (!response.ok) return null;
  const body = (await response.json()) as { name?: unknown };
  return typeof body.name === 'string' ? body.name : null;
}

const outFlag = process.argv.indexOf('--out');
const outPath = outFlag === -1 ? null : process.argv[outFlag + 1];
if (outFlag !== -1 && !outPath) {
  console.error('Usage: node --experimental-strip-types scripts/modern-source-dry-run.ts [--out report.json]');
  process.exit(1);
}

const name = await shopName();
const counts: Count = {
  read: 0,
  unavailable: 0,
  otherHold: 0,
  modern: 0,
  modernByName: 0,
  modernByYear: 0,
  modernHeld: 0,
  wouldPublish: 0,
  modernWouldPublish: 0,
};

for (const product of await pages()) {
  counts.read += 1;
  const mapped = mapProduct(product as never, ORIGIN, 'USD', name);
  if (!('item' in mapped)) continue;
  const item = mapped.item;
  if (!item.available) counts.unavailable += 1;
  if (item.holdReason) counts.otherHold += 1;
  const parts = modernParts({ title: item.title });
  const modern = parts.year || parts.name;
  if (modern) {
    counts.modern += 1;
    if (parts.name) counts.modernByName += 1;
    if (parts.year) counts.modernByYear += 1;
  }
  const publishable = item.available && !item.holdReason;
  const publish = publishable && !modern;
  if (publish) counts.wouldPublish += 1;
  if (publish && modern) counts.modernWouldPublish += 1;
  if (publishable && modern) counts.modernHeld += 1;
}

const report = {
  shop: ORIGIN,
  writes: 0,
  ...counts,
};

const json = JSON.stringify(report, null, 2);
console.log(json);
if (outPath) writeFileSync(outPath, `${json}\n`);
if (counts.modernWouldPublish !== 0) process.exit(1);
