import { useMemo, useState } from 'react';
import { ActivityIndicator, ScrollView, useWindowDimensions, View } from 'react-native';

import { Button, Centered, Message, Spinner } from '@/components/ui';
import { useCatalogueRefreshedAt } from '@/data/catalogueRefresh';
import { useBrowse, useFeed } from '@/data/feed';
import { FilterPanel } from '@/features/filters/FilterPanel';
import { FilterSheet } from '@/features/filters/FilterSheet';
import { NO_FILTERS, toFeedSpec, type Filters } from '@/features/filters/spec';
import { useFacets } from '@/features/filters/useFacets';
import { feed, inset, layout, space, stack } from '@/lib/design';

import { FeedGrid } from './FeedGrid';
import { dedupeWatches } from './rows';
import { useRefreshLabel } from './useRefreshLabel';

export function CatalogueFeed({ dated }: { dated: boolean }) {
  const { width } = useWindowDimensions();
  const railed = width >= feed.fourAcross;
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [refreshing, setRefreshing] = useState(false);
  const spec = useMemo(() => toFeedSpec(filters), [filters]);
  const datedQuery = useFeed(spec, dated);
  const browseQuery = useBrowse(spec, !dated);
  const query = dated ? datedQuery : browseQuery;
  const refreshed = useCatalogueRefreshedAt();
  const refreshLabel = useRefreshLabel(dated ? (refreshed.data ?? null) : null);
  const { facets, refetch: refetchFacets } = useFacets(spec);
  const watches = useMemo(() => dedupeWatches(query.data?.pages.flat() ?? []), [query.data]);

  const loadMore = () => {
    if (query.hasNextPage && !query.isFetchingNextPage && !query.isFetchNextPageError) {
      void query.fetchNextPage();
    }
  };

  const handleRefresh = () => {
    setRefreshing(true);
    void Promise.all([query.refetch(), refetchFacets(), refreshed.refetch()]).finally(() => setRefreshing(false));
  };

  const footer = query.isFetchingNextPage ? (
    <View style={{ paddingVertical: space.lg }}>
      <ActivityIndicator />
    </View>
  ) : query.isFetchNextPageError ? (
    <View style={{ paddingVertical: space.lg, gap: stack.related, alignItems: 'flex-start' }}>
      <Message tone="error" text="More watches did not load." />
      <Button label="Try again" variant="ghost" onPress={() => void query.fetchNextPage()} />
    </View>
  ) : null;

  const results = (() => {
    if (query.isPending) return <Spinner />;
    if (watches.length === 0) {
      return (
        <Centered>
          {query.isError ? (
            <>
              <Message tone="error" text="The watches did not load." />
              <Button label="Try again" variant="ghost" onPress={() => void query.refetch()} />
            </>
          ) : spec ? (
            <>
              <Message text="No watches match these filters." />
              <Button label="Clear filters" variant="ghost" onPress={() => setFilters(NO_FILTERS)} />
            </>
          ) : (
            <Message text="No watches yet." />
          )}
        </Centered>
      );
    }
    return (
      <FeedGrid
        key={JSON.stringify(spec)}
        watches={watches}
        days={dated}
        surface={dated ? 'buy' : 'browse'}
        onEndReached={loadMore}
        refreshing={refreshing}
        onRefresh={handleRefresh}
        footer={footer}
        refreshLabel={refreshLabel}
      />
    );
  })();

  return (
    <View style={{ flex: 1, flexDirection: railed ? 'row' : 'column' }}>
      {railed ? (
        <ScrollView
          testID="filter-rail"
          style={{ width: layout.filterRail, flexGrow: 0 }}
          contentContainerStyle={{ padding: inset.screen }}>
          <FilterPanel filters={filters} facets={facets} onChange={setFilters} />
        </ScrollView>
      ) : (
        <FilterSheet filters={filters} facets={facets} onChange={setFilters} />
      )}
      <View style={{ flex: 1 }}>{results}</View>
    </View>
  );
}
