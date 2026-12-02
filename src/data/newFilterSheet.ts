import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import { catalogueFacets, UNKNOWN_FACET_VALUE } from '@/features/filters/facets';
import { matchesListing } from '@/features/filters/match';
import { canonicalize } from '@/features/filters/spec';
import type { Filters } from '@/features/filters/types';
import type { Json } from '@/lib/database';
import { demo, isDemo } from '@/lib/demo';
import type { DealerIdentity, FacetWatch, Listing } from '@/lib/models';
import { supabase } from '@/lib/supabase';

import { useDealerDirectory } from './dealers';
import { rowsInChunks } from './listings';
import { matchingListingIds } from './listingMatch';
import { useNewBatch } from './newListings';

const FACET_COLUMNS =
  'id, brand, brand_key, model, reference, dealer_id, style, case_material, winding, complications, price_cents, price_usd_cents, currency, case_size_mm, year' as const;

type FacetRow = Pick<
  Listing,
  | 'id'
  | 'brand'
  | 'brand_key'
  | 'model'
  | 'reference'
  | 'dealer_id'
  | 'style'
  | 'case_material'
  | 'winding'
  | 'complications'
  | 'price_cents'
  | 'price_usd_cents'
  | 'currency'
  | 'case_size_mm'
  | 'year'
>;

const EMPTY_FACETS: ReturnType<typeof catalogueFacets> = [];
const EMPTY_IDS: readonly string[] = [];

async function fetchFacetRows(ids: readonly string[]): Promise<FacetRow[]> {
  return rowsInChunks([...ids], (slice) =>
    supabase.from('listings').select(FACET_COLUMNS).in('id', slice),
  );
}

function watchFrom(row: FacetRow, names: ReadonlyMap<string, string>): FacetWatch {
  const dealer: DealerIdentity = {
    id: row.dealer_id,
    name: names.get(row.dealer_id) ?? '',
    website: null,
    description: null,
    instagram: null,
    logo_url: null,
  };
  return { ...row, dealer };
}

export function useNewFilterSheet(filters: Filters, enabled: boolean) {
  const batch = useNewBatch(enabled);
  const directory = useDealerDirectory();
  const current = batch.data ?? null;
  const ids = current?.listingIds ?? EMPTY_IDS;
  const canonical = canonicalize(filters);
  const specActive = canonical.key !== '{}';
  const matched = useQuery({
    queryKey: ['new-match', current?.id ?? 'none', canonical.key, ids] as const,
    enabled: enabled && !isDemo && specActive && ids.length > 0,
    staleTime: Infinity,
    queryFn: () => matchingListingIds(ids, canonical.spec as Json),
  });
  const rows = useQuery({
    queryKey: ['new-facet-rows', current?.id ?? 'none'] as const,
    enabled: enabled && !isDemo && ids.length > 0,
    staleTime: Infinity,
    queryFn: () => fetchFacetRows(ids),
  });
  const names = useMemo(
    () => new Map((directory.data ?? []).map((shop) => [shop.id, shop.name])),
    [directory.data],
  );
  const facets = useMemo(() => {
    if (!enabled) return EMPTY_FACETS;
    if (isDemo) {
      return catalogueFacets(demo.listings(ids), filters).filter(
        (facet) => facet.value !== UNKNOWN_FACET_VALUE,
      );
    }
    if (!rows.data) return EMPTY_FACETS;
    const watches = rows.data.map((row) => watchFrom(row, names));
    return catalogueFacets(watches, filters).filter((facet) => facet.value !== UNKNOWN_FACET_VALUE);
  }, [enabled, filters, ids, names, rows.data]);

  let count: number | undefined;
  if (!enabled) count = undefined;
  else if (batch.isPending) count = undefined;
  else if (!current) count = 0;
  else if (isDemo) count = demo.listings(ids).filter((card) => matchesListing(card, filters)).length;
  else if (!specActive) count = ids.length;
  else if (matched.isPending) count = undefined;
  else count = matched.data?.length;

  return { count, facets };
}
