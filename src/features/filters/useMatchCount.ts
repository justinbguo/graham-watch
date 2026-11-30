import { useQuery } from '@tanstack/react-query';

import { useDealerShop } from '@/data/dealers';
import { keys } from '@/data/keys';
import { useListingMatch } from '@/data/listingMatch';
import { fetchCounts } from '@/data/listings';
import { useNewFilterSheet } from '@/data/newFilterSheet';
import { useSearchCount } from '@/data/search';
import { isDemo } from '@/lib/demo';

import { matchesListing } from './match';
import { useFilters, type Surface } from './provider';

/** Live match count for the filter sheet footer and summary. */
export function useFilterMatchCount(surface: Surface, dealerId?: string) {
  const api = useFilters(surface, dealerId);
  const search = useSearchCount(api.filters);
  const shop = useDealerShop(surface === 'shop' ? (dealerId ?? '') : '');

  const deck = useQuery({
    queryKey: keys.filterMatch(api.filters),
    enabled: surface === 'deck',
    queryFn: () => fetchCounts(api.filters).then((row) => row.matched),
    placeholderData: (previous) => previous,
  });
  const newest = useNewFilterSheet(api.filters, surface === 'new');
  const shopListings = shop.data?.listings ?? [];
  const shopMatch = useListingMatch(
    shopListings.map((card) => card.id),
    api.filters,
    surface === 'shop' && !isDemo,
  );

  if (surface === 'search') return search.data;
  if (surface === 'deck') return deck.data;
  if (surface === 'new') return newest.count;
  if (surface === 'shop') {
    if (isDemo) return shopListings.filter((card) => matchesListing(card, api.filters)).length;
    return shopMatch.data?.length;
  }
  return undefined;
}
