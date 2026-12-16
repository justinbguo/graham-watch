import { createClient } from 'npm:@supabase/supabase-js@^2';

import { cardPhoto } from '../supabase/functions/import-listings/cardPhoto.ts';
import { config, describeTarget, serviceKey } from './_supabase.mjs';
import { cardBackfillRefusal } from './card-backfill.ts';

const write = Deno.args.includes('--write');
const hosted = Deno.args.includes('--hosted');
const limitArg = Deno.args.find((arg) => arg.startsWith('--limit='));
const limit = limitArg ? Number(limitArg.slice('--limit='.length)) : Number.POSITIVE_INFINITY;

if (!Number.isFinite(limit) && limit !== Number.POSITIVE_INFINITY) {
  console.error('--limit= must be a number.');
  Deno.exit(1);
}

const { url } = config();
const refusal = cardBackfillRefusal(url, { write, hosted });
if (refusal) {
  console.error(refusal);
  Deno.exit(1);
}

const supabase = createClient(url, serviceKey(), { auth: { persistSession: false, autoRefreshToken: false } });

console.log(`${describeTarget()} ${write ? 'write' : 'dry-run'}`);

function variantPath(storagePath: string): string {
  const slash = storagePath.lastIndexOf('/');
  const file = storagePath.slice(slash + 1);
  const dot = file.lastIndexOf('.');
  const stem = dot > 0 ? file.slice(0, dot) : file;
  return `${storagePath.slice(0, slash + 1)}${stem}.card.webp`;
}

let after = '00000000-0000-0000-0000-000000000000';
let seen = 0;
let stored = 0;
let keptOriginal = 0;
let failed = 0;
let sourceBytes = 0;
let cardBytes = 0;

while (seen < limit) {
  const pageSize = Math.min(40, limit - seen);
  const { data, error } = await supabase
    .from('listing_photos')
    .select('id, storage_path')
    .is('card_path', null)
    .not('storage_path', 'is', null)
    .gt('id', after)
    .order('id')
    .limit(pageSize);
  if (error) {
    console.error(error.message);
    Deno.exit(1);
  }
  if (!data?.length) break;
  for (const row of data) {
    if (!row.storage_path) continue;
    after = row.id;
    seen += 1;
    const downloaded = await supabase.storage.from('listing-photos').download(row.storage_path);
    if (downloaded.error || !downloaded.data) {
      failed += 1;
      console.error(`${row.id} ${downloaded.error?.message ?? 'empty download'}`);
      continue;
    }
    const bytes = new Uint8Array(await downloaded.data.arrayBuffer());
    sourceBytes += bytes.byteLength;
    const card = await cardPhoto(bytes);
    if (card.kind !== 'webp') {
      if (card.kind === 'failed') failed += 1;
      else keptOriginal += 1;
      if (write) {
        const updated = await supabase
          .from('listing_photos')
          .update({ card_path: row.storage_path })
          .eq('id', row.id)
          .is('card_path', null);
        if (updated.error) console.error(`${row.id} ${updated.error.message}`);
      }
      continue;
    }
    stored += 1;
    cardBytes += card.bytes.byteLength;
    if (!write) continue;
    const cardPath = variantPath(row.storage_path);
    const uploaded = await supabase.storage.from('listing-photos').upload(cardPath, card.bytes, {
      contentType: 'image/webp',
      upsert: true,
    });
    if (uploaded.error) {
      failed += 1;
      stored -= 1;
      console.error(`${row.id} ${uploaded.error.message}`);
      continue;
    }
    const updated = await supabase.from('listing_photos').update({ card_path: cardPath }).eq('id', row.id).is('card_path', null);
    if (updated.error) console.error(`${row.id} ${updated.error.message}`);
  }
  if (data.length < pageSize) break;
}

console.log(JSON.stringify({ seen, stored, keptOriginal, failed, sourceBytes, cardBytes, write }));
