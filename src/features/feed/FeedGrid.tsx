import { useMemo, useState, type ReactElement } from 'react';
import { FlatList, Text, View } from 'react-native';

import type { FeedWatch } from '@/data/feed';
import type { GuestSurface } from '@/data/guestEvents';
import { feed, inset, layout, space, type, type Theme } from '@/lib/design';
import { useThemedStyles } from '@/providers/theme';

import { FeedCard } from './FeedCard';
import { catalogueToday, feedColumns, feedRows, type FeedRow } from './rows';

export function FeedGrid({
  watches,
  days,
  shops,
  surface,
  onEndReached,
  footer,
}: {
  watches: readonly FeedWatch[];
  days: boolean;
  shops: boolean;
  surface: GuestSurface;
  onEndReached?: () => void;
  footer?: ReactElement | null;
}) {
  const styles = useThemedStyles(gridStyles);
  const [listWidth, setListWidth] = useState(0);
  const contentWidth = Math.min(listWidth, layout.feed) - inset.screen * 2;
  const columns = feedColumns(listWidth, feed);
  const cardWidth = Math.floor((contentWidth - feed.columnGap * (columns - 1)) / columns);
  const rows = useMemo(
    () => (listWidth ? feedRows(watches, columns, { days, shops, today: catalogueToday(new Date()) }) : []),
    [watches, columns, days, shops, listWidth],
  );

  const renderRow = ({ item }: { item: FeedRow<FeedWatch> }) => {
    if (item.kind === 'day') {
      return (
        <Text testID="feed-day" accessibilityRole="header" style={styles.day}>
          {item.label}
        </Text>
      );
    }
    if (item.kind === 'shop') {
      return (
        <Text testID="feed-shop" accessibilityRole="header" style={styles.shop}>
          {item.label}
        </Text>
      );
    }
    return (
      <View style={styles.row}>
        {item.watches.map((watch) => (
          <FeedCard key={watch.id} watch={watch} width={cardWidth} surface={surface} />
        ))}
      </View>
    );
  };

  return (
    <FlatList
      testID="feed-list"
      data={rows}
      keyExtractor={(row) => row.key}
      renderItem={renderRow}
      onLayout={(event) => setListWidth(event.nativeEvent.layout.width)}
      onEndReached={onEndReached}
      onEndReachedThreshold={2}
      ListFooterComponent={footer}
      initialNumToRender={8}
      windowSize={7}
      contentContainerStyle={styles.content}
    />
  );
}

const gridStyles = (theme: Theme) => ({
  content: {
    width: '100%' as const,
    maxWidth: layout.feed,
    alignSelf: 'center' as const,
    paddingHorizontal: inset.screen,
    paddingBottom: space.xxl,
  },
  day: {
    ...type.title,
    color: theme.color.text,
    marginBottom: space.md,
  },
  shop: {
    ...type.labelStrong,
    color: theme.color.text,
    marginBottom: space.sm,
  },
  row: {
    flexDirection: 'row' as const,
    alignItems: 'flex-start' as const,
    gap: feed.columnGap,
    marginBottom: feed.rowGap,
  },
});
