import { keepPreviousData, useQuery } from '@tanstack/react-query';

import type { FeedSpec } from '@/data/feed';
import type { Json } from '@/lib/database';
import { supabase } from '@/lib/supabase';

export type Facet = { value: string; label: string; count: number };

export type Facets = { brands: Facet[]; dealers: Facet[] };

const NONE: Facets = { brands: [], dealers: [] };

async function fetchFacets(spec: FeedSpec | null): Promise<Facets> {
  const { data, error } = await supabase.rpc('listing_facets_v2', { p_spec: (spec ?? {}) as Json });
  if (error) throw error;
  const pick = (kind: string): Facet[] =>
    data
      .filter((row) => row.kind === kind && row.value !== '')
      .map((row) => ({ value: row.value, label: row.label, count: Number(row.count) }));
  return { brands: pick('brand'), dealers: pick('dealer') };
}

export function useFacets(spec: FeedSpec | null): { facets: Facets; refetch: () => Promise<unknown> } {
  const query = useQuery({
    queryKey: ['feed-facets', spec],
    queryFn: () => fetchFacets(spec),
    placeholderData: keepPreviousData,
  });
  return { facets: query.data ?? NONE, refetch: query.refetch };
}
