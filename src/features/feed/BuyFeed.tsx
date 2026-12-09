import { useMemo, useState } from 'react';
import { ActivityIndicator, ScrollView, useWindowDimensions, View } from 'react-native';

import { Button, Centered, Message, Spinner } from '@/components/ui';
import { useFeed } from '@/data/feed';
import { FilterPanel } from '@/features/filters/FilterPanel';
import { FilterSheet } from '@/features/filters/FilterSheet';
import { NO_FILTERS, toFeedSpec, type Filters } from '@/features/filters/spec';
import { useFacets } from '@/features/filters/useFacets';
import { feed, inset, layout, space } from '@/lib/design';

import { FeedGrid } from './FeedGrid';

export function BuyFeed() {
  const { width } = useWindowDimensions();
  const railed = width >= feed.fourAcross;
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const spec = useMemo(() => toFeedSpec(filters), [filters]);
  const query = useFeed(spec);
  const facets = useFacets(spec);
  const watches = useMemo(() => query.data?.pages.flat() ?? [], [query.data]);

  const loadMore = () => {
    if (query.hasNextPage && !query.isFetchingNextPage) void query.fetchNextPage();
  };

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
        days
        shops
        surface="buy"
        onEndReached={loadMore}
        footer={
          query.isFetchingNextPage ? (
            <View style={{ paddingVertical: space.lg }}>
              <ActivityIndicator />
            </View>
          ) : null
        }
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
