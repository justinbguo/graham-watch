import { useMemo } from 'react';
import { ActivityIndicator, View } from 'react-native';

import { Button, Centered, Message, Spinner } from '@/components/ui';
import { useFeed } from '@/data/feed';
import { space } from '@/lib/design';

import { FeedGrid } from './FeedGrid';

export function BuyFeed() {
  const query = useFeed();
  const watches = useMemo(() => query.data?.pages.flat() ?? [], [query.data]);

  if (query.isPending) return <Spinner />;
  if (watches.length === 0) {
    return (
      <Centered>
        {query.isError ? (
          <>
            <Message tone="error" text="The watches did not load." />
            <Button label="Try again" variant="ghost" onPress={() => void query.refetch()} />
          </>
        ) : (
          <Message text="No watches yet." />
        )}
      </Centered>
    );
  }

  const loadMore = () => {
    if (query.hasNextPage && !query.isFetchingNextPage) void query.fetchNextPage();
  };

  return (
    <FeedGrid
      watches={watches}
      days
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
}
