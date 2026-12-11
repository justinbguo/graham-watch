import { useMemo, useState, type ReactElement } from 'react';
import { FlatList, Text, View } from 'react-native';

import type { FeedWatch } from '@/data/feed';
import type { GuestSurface } from '@/data/guestEvents';
import { feed, inset, layout, space, type, type Theme } from '@/lib/design';
import { useThemedStyles } from '@/providers/theme';

import { FeedCard } from './FeedCard';
import { catalogueToday, feedColumns, feedRows, refreshScheduleLabel, type FeedRow } from './rows';
import { useCatalogueClock } from './useCatalogueClock';

export function FeedGrid({
  watches,
  days,
  surface,
  onEndReached,
  refreshing,
  onRefresh,
  footer,
}: {
  watches: readonly FeedWatch[];
  days: boolean;
  surface: GuestSurface;
  onEndReached?: () => void;
  refreshing?: boolean;
  onRefresh?: () => void;
  footer?: ReactElement | null;
}) {
  const styles = useThemedStyles(gridStyles);
  const [listWidth, setListWidth] = useState(0);
  const contentWidth = Math.min(listWidth, layout.feed) - inset.screen * 2;
  const columns = feedColumns(listWidth, feed);
  const cardWidth = Math.max(0, Math.floor((contentWidth - feed.columnGap * (columns - 1)) / columns));
  const now = useCatalogueClock();
  const refreshSchedule = useMemo(() => refreshScheduleLabel(now), [now]);
  const rows = useMemo(
    () => (listWidth ? feedRows(watches, columns, { days, today: catalogueToday(now) }) : []),
    [watches, columns, days, listWidth, now],
  );

  const renderRow = ({ item }: { item: FeedRow<FeedWatch> }) => {
    if (item.kind === 'day') {
      return (
        <View style={styles.dayRow}>
          <Text testID="feed-day" accessibilityRole="header" style={styles.day}>
            {item.label}
          </Text>
          {item.isFirst ? (
            <Text testID="feed-refresh-schedule" style={styles.refreshSchedule}>
              {refreshSchedule}
            </Text>
          ) : null}
        </View>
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
      refreshing={refreshing}
      onRefresh={onRefresh}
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
  dayRow: {
    flexDirection: 'row' as const,
    flexWrap: 'wrap' as const,
    alignItems: 'baseline' as const,
    justifyContent: 'space-between' as const,
    gap: space.sm,
    marginBottom: space.md,
  },
  day: {
    ...type.title,
    color: theme.color.text,
  },
  refreshSchedule: {
    ...type.caption,
    color: theme.color.textMuted,
  },
  row: {
    flexDirection: 'row' as const,
    alignItems: 'flex-start' as const,
    gap: feed.columnGap,
    marginBottom: feed.rowGap,
  },
});
