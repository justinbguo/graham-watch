import { useInfiniteQuery } from '@tanstack/react-query';

import { supabase } from '@/lib/supabase';

import { displayPhotoUrl } from './photoUrl';

const PAGE_SIZE = 48;
const PHOTO_BUCKET = 'listing-photos';
const PHOTO_PIXEL_RATIO = 2;

const FEED_COLUMNS =
  'id, dealer_id, brand, model, reference, year, price_cents, price_usd_cents, currency, source_url, created_at, listing_photos(source_url, storage_path, position)' as const;

type Row = {
  id: string;
  dealer_id: string;
  brand: string | null;
  model: string | null;
  reference: string | null;
  year: number | null;
  price_cents: number | null;
  price_usd_cents: number | null;
  currency: string | null;
  source_url: string;
  created_at: string;
  listing_photos: { source_url: string; storage_path: string | null; position: number }[];
};

export type FeedPhoto = { sourceUrl: string; storagePath: string | null };

export type FeedWatch = {
  id: string;
  dealerId: string;
  brand: string | null;
  model: string | null;
  reference: string | null;
  year: number | null;
  price_cents: number | null;
  price_usd_cents: number | null;
  currency: string | null;
  sourceUrl: string;
  createdAt: string;
  photo: FeedPhoto | null;
};

type Cursor = { createdAt: string; id: string };

function toFeedWatch(row: Row): FeedWatch {
  const first = [...row.listing_photos].sort((a, b) => a.position - b.position)[0];
  return {
    id: row.id,
    dealerId: row.dealer_id,
    brand: row.brand,
    model: row.model,
    reference: row.reference,
    year: row.year,
    price_cents: row.price_cents,
    price_usd_cents: row.price_usd_cents,
    currency: row.currency,
    sourceUrl: row.source_url,
    createdAt: row.created_at,
    photo: first ? { sourceUrl: first.source_url, storagePath: first.storage_path } : null,
  };
}

export function feedPhotoUrl(photo: FeedPhoto, displayPx: number): string {
  if (photo.storagePath) {
    const width = Math.ceil(displayPx * PHOTO_PIXEL_RATIO);
    return supabase.storage.from(PHOTO_BUCKET).getPublicUrl(photo.storagePath, { transform: { width, quality: 75 } })
      .data.publicUrl;
  }
  return displayPhotoUrl(photo.sourceUrl, displayPx, PHOTO_PIXEL_RATIO);
}

async function fetchFeedPage(cursor: Cursor | null): Promise<FeedWatch[]> {
  let query = supabase
    .from('listings')
    .select(FEED_COLUMNS)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .order('position', { referencedTable: 'listing_photos', ascending: true })
    .limit(1, { referencedTable: 'listing_photos' })
    .limit(PAGE_SIZE);
  if (cursor) {
    query = query.or(
      `created_at.lt."${cursor.createdAt}",and(created_at.eq."${cursor.createdAt}",id.lt.${cursor.id})`,
    );
  }
  const { data, error } = await query;
  if (error) throw error;
  return (data as Row[]).map(toFeedWatch);
}

export function useFeed() {
  return useInfiniteQuery({
    queryKey: ['feed'],
    queryFn: ({ pageParam }) => fetchFeedPage(pageParam),
    initialPageParam: null as Cursor | null,
    getNextPageParam: (page) => {
      const last = page.at(-1);
      return page.length < PAGE_SIZE || !last ? undefined : { createdAt: last.createdAt, id: last.id };
    },
  });
}
