import { useState } from 'react';

import { Button, Centered, Message, Spinner } from '@/components/ui';
import { useSavedWatches } from '@/data/saved';

import { FeedGrid } from './FeedGrid';

export function Wishlist() {
  const saved = useSavedWatches();
  const [refreshing, setRefreshing] = useState(false);

  const handleRefresh = () => {
    setRefreshing(true);
    void saved.refetch().finally(() => setRefreshing(false));
  };

  if (saved.isPending) return <Spinner />;
  if (saved.watches.length === 0) {
    return (
      <Centered>
        {saved.isError ? (
          <>
            <Message tone="error" text="Your saved watches did not load." />
            <Button label="Try again" variant="ghost" onPress={() => void saved.refetch()} />
          </>
        ) : (
          <Message text="Nothing saved yet. Tap the heart on a watch to keep it here." />
        )}
      </Centered>
    );
  }

  return (
    <FeedGrid
      watches={saved.watches}
      days={false}
      surface="wishlist"
      refreshing={refreshing}
      onRefresh={handleRefresh}
    />
  );
}
