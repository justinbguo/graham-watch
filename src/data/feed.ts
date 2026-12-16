import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';

import { env } from '@/lib/env';
import { supabase } from '@/lib/supabase';

import { cardPhotoSources } from './photoUrl';

const PAGE_SIZE = 48;

export type FeedSpec = {
  brands?: string[];
  dealers?: string[];
  prices?: { min: number | null; max: number | null }[];
  sizes?: string[];
  eras?: string[];
};

type Row = {
  id: string;
  dealer_id: string;
  dealer_name: string | null;
  dealer_logo_url: string | null;
  brand: string | null;
  model: string | null;
  reference: string | null;
  year: number | null;
  price_cents: number | null;
  price_usd_cents: number | null;
  currency: string | null;
  source_url: string;
  created_at: string;
  day: string;
  photo_url: string | null;
  photo_path: string | null;
  card_path: string | null;
};

export type FeedPhoto = { sourceUrl: string; storagePath: string | null; cardPath: string | null };

export type FeedWatch = {
  id: string;
  dealerId: string;
  dealerName: string | null;
  dealerLogoUrl: string | null;
  brand: string | null;
  model: string | null;
  reference: string | null;
  year: number | null;
  price_cents: number | null;
  price_usd_cents: number | null;
  currency: string | null;
  sourceUrl: string;
  createdAt: string;
  day: string;
  photo: FeedPhoto | null;
  browseScore?: number;
};

type Cursor = { p_after_day: string; p_after_dealer: string; p_after_at: string; p_after_id: string };

function toFeedWatch(row: Row): FeedWatch {
  return {
    id: row.id,
    dealerId: row.dealer_id,
    dealerName: row.dealer_name,
    dealerLogoUrl: row.dealer_logo_url,
    brand: row.brand,
    model: row.model,
    reference: row.reference,
    year: row.year,
    price_cents: row.price_cents,
    price_usd_cents: row.price_usd_cents,
    currency: row.currency,
    sourceUrl: row.source_url,
    createdAt: row.created_at,
    day: row.day,
    photo: row.photo_url
      ? { sourceUrl: row.photo_url, storagePath: row.photo_path, cardPath: row.card_path }
      : null,
  };
}

export function feedPhotoUrl(photo: FeedPhoto): { uri: string; fallback: string | null } {
  return cardPhotoSources(env.supabaseUrl, photo);
}

async function fetchFeedPage(cursor: Cursor | null, spec: FeedSpec | null): Promise<FeedWatch[]> {
  const { data, error } = await supabase.rpc('buyer_feed', { ...cursor, p_limit: PAGE_SIZE, p_spec: spec ?? undefined });
  if (error) throw error;
  return (data as Row[]).map(toFeedWatch);
}

const SAVED_COLUMNS =
  'id, dealer_id, dealer:dealers(name, logo_url), brand, model, reference, year, price_cents, price_usd_cents, currency, source_url, created_at, day:pacific_day, listing_photos(source_url, storage_path, card_path)' as const;

type SavedRow = Omit<Row, 'photo_url' | 'photo_path' | 'card_path' | 'dealer_name' | 'dealer_logo_url'> & {
  dealer: { name: string; logo_url: string | null } | null;
  listing_photos: { source_url: string; storage_path: string | null; card_path: string | null }[];
};

export async function fetchFeedWatches(ids: readonly string[]): Promise<FeedWatch[]> {
  if (ids.length === 0) return [];
  const { data, error } = await supabase
    .from('listings')
    .select(SAVED_COLUMNS)
    .in('id', [...ids])
    .order('position', { referencedTable: 'listing_photos', ascending: true })
    .limit(1, { referencedTable: 'listing_photos' });
  if (error) throw error;
  return (data as SavedRow[]).map(({ listing_photos: [photo], dealer, ...row }) =>
    toFeedWatch({
      ...row,
      dealer_name: dealer?.name ?? null,
      dealer_logo_url: dealer?.logo_url ?? null,
      photo_url: photo?.source_url ?? null,
      photo_path: photo?.storage_path ?? null,
      card_path: photo?.card_path ?? null,
    }),
  );
}

export function useFeed(spec: FeedSpec | null, enabled = true) {
  return useInfiniteQuery({
    queryKey: ['feed', spec],
    queryFn: ({ pageParam }) => fetchFeedPage(pageParam, spec),
    enabled,
    placeholderData: keepPreviousData,
    initialPageParam: null as Cursor | null,
    getNextPageParam: (page): Cursor | undefined => {
      const last = page.at(-1);
      if (page.length < PAGE_SIZE || !last) return undefined;
      return { p_after_day: last.day, p_after_dealer: last.dealerId, p_after_at: last.createdAt, p_after_id: last.id };
    },
  });
}

type BrowseCursor = { p_after_score: number; p_after_at: string; p_after_id: string };

type BrowseRow = Row & { browse_score: number };

async function fetchBrowsePage(cursor: BrowseCursor | null, spec: FeedSpec | null): Promise<FeedWatch[]> {
  const { data, error } = await supabase.rpc('buyer_browse', {
    ...cursor,
    p_limit: PAGE_SIZE,
    p_spec: spec ?? undefined,
  });
  if (error) throw error;
  return (data as BrowseRow[]).map((row) => ({ ...toFeedWatch(row), browseScore: row.browse_score }));
}

export function useBrowse(spec: FeedSpec | null, enabled = true) {
  return useInfiniteQuery({
    queryKey: ['browse', spec],
    queryFn: ({ pageParam }) => fetchBrowsePage(pageParam, spec),
    enabled,
    placeholderData: keepPreviousData,
    initialPageParam: null as BrowseCursor | null,
    getNextPageParam: (page): BrowseCursor | undefined => {
      const last = page.at(-1);
      if (page.length < PAGE_SIZE || !last || last.browseScore == null) return undefined;
      return { p_after_score: last.browseScore, p_after_at: last.createdAt, p_after_id: last.id };
    },
  });
}
