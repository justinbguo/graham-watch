import { Platform, Pressable, Text, View } from 'react-native';

import { feedPhotoUrl, type FeedWatch } from '@/data/feed';
import { logDealerOpen, type GuestSurface } from '@/data/guestEvents';
import { feed, space, type, type Theme } from '@/lib/design';
import { formatBuyerPrice, statedText } from '@/lib/format';
import { openExternal } from '@/lib/openExternal';
import { useThemedStyles } from '@/providers/theme';

import { FeedPhoto } from './FeedPhoto';
import { SaveHeart } from './SaveHeart';

function webLink(watch: FeedWatch): object {
  if (Platform.OS !== 'web') return {};
  return {
    href: watch.sourceUrl,
    hrefAttrs: { target: '_blank', rel: 'noopener noreferrer' },
    dataSet: { listingId: watch.id },
  };
}

export function FeedCard({ watch, width, surface }: { watch: FeedWatch; width: number; surface: GuestSurface }) {
  const styles = useThemedStyles(cardStyles);
  const frame = { width, height: width / feed.photoAspect };
  const maker = statedText(watch.brand) ?? '';
  const line = statedText(watch.reference) ?? statedText(watch.model) ?? '';
  const price = formatBuyerPrice(watch);
  const label = [maker, line, watch.year, price].filter(Boolean).join(', ');
  const photoUri = watch.photo ? feedPhotoUrl(watch.photo, width) : null;

  const open = () => {
    logDealerOpen(watch, surface);
    if (Platform.OS !== 'web') openExternal(watch.sourceUrl);
  };

  return (
    <View style={{ width }}>
      <Pressable
        testID="feed-card"
        accessibilityRole="link"
        accessibilityLabel={label}
        onPress={open}
        {...webLink(watch)}>
        <View style={[styles.frame, frame]}>
          {photoUri ? <FeedPhoto key={photoUri} uri={photoUri} frame={frame} /> : null}
        </View>
        <Text testID="feed-card-maker" numberOfLines={1} style={styles.maker}>
          {maker}
        </Text>
        <Text testID="feed-card-reference" numberOfLines={1} style={styles.line}>
          {line}
        </Text>
        <Text numberOfLines={1} style={styles.meta}>
          {watch.year != null ? (
            <>
              <Text testID="feed-card-year">{watch.year}</Text>
              {' · '}
            </>
          ) : null}
          <Text testID="feed-card-price">{price}</Text>
        </Text>
      </Pressable>
      <View style={styles.save}>
        <SaveHeart id={watch.id} />
      </View>
    </View>
  );
}

const cardStyles = (theme: Theme) => ({
  frame: {
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: theme.color.surface,
  },
  save: {
    position: 'absolute' as const,
    top: 0,
    right: 0,
  },
  maker: {
    ...type.labelStrong,
    color: theme.color.text,
    marginTop: space.sm,
  },
  line: {
    ...type.label,
    color: theme.color.text,
  },
  meta: {
    ...type.label,
    color: theme.color.textMuted,
  },
});
