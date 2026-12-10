import { useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { feedPhotoUrl, type FeedWatch } from '@/data/feed';
import { logDealerOpen, type GuestSurface } from '@/data/guestEvents';
import { feed, HIT_TARGET, space, type, type Theme } from '@/lib/design';
import { formatBuyerPrice, statedText } from '@/lib/format';
import { openExternal } from '@/lib/openExternal';
import { useThemedStyles } from '@/providers/theme';

import { DealerIcon } from './DealerIcon';
import { FeedPhoto } from './FeedPhoto';
import { cardTextWidth, photoFrameSize, photoSize } from './rows';
import { SaveHeart } from './SaveHeart';

const measuredAspects = new Map<string, number>();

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
  const photoKey = watch.photo?.sourceUrl ?? '';
  const [aspect, setAspect] = useState(() => measuredAspects.get(photoKey) ?? feed.placeholderAspect);
  const photo = photoSize(width, aspect, feed.tallestAspect);
  const frame = photoFrameSize(width, photo, feed.shortestAspect);
  const textWidth = cardTextWidth(width, photo.width, feed.minTextShare);
  const photoLeft = (textWidth - photo.width) / 2;
  const maker = statedText(watch.brand) ?? '';
  const line = statedText(watch.reference) ?? statedText(watch.model) ?? '';
  const price = formatBuyerPrice(watch);
  const label = [maker, line, watch.year, price].filter(Boolean).join(', ');
  const photoUri = watch.photo ? feedPhotoUrl(watch.photo, width) : null;

  const measure = (next: number) => {
    measuredAspects.set(photoKey, next);
    setAspect(next);
  };

  const open = () => {
    logDealerOpen(watch, surface);
    if (Platform.OS !== 'web') openExternal(watch.sourceUrl);
  };

  return (
    <View style={[styles.slot, { width }]}>
      <View style={{ width: textWidth }}>
        <Pressable
          testID="feed-card"
          accessibilityRole="link"
          accessibilityLabel={label}
          onPress={open}
          {...webLink(watch)}>
          <View style={[styles.photo, frame]}>
            {photoUri ? <FeedPhoto key={photoUri} uri={photoUri} box={photo} onAspect={measure} /> : null}
          </View>
          <View style={styles.text}>
            <View style={styles.top}>
              <Text testID="feed-card-maker" numberOfLines={1} style={styles.maker}>
                {maker}
              </Text>
              {watch.dealerName ? (
                <View style={styles.dealerRow}>
                  <DealerIcon uri={watch.dealerLogoUrl} size={feed.dealerIcon} />
                  <Text testID="feed-card-dealer" numberOfLines={1} style={styles.dealer}>
                    {watch.dealerName}
                  </Text>
                </View>
              ) : null}
            </View>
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
          </View>
        </Pressable>
        <View style={[styles.save, { left: photoLeft + photo.width - HIT_TARGET }]}>
          <SaveHeart id={watch.id} />
        </View>
      </View>
    </View>
  );
}

const cardStyles = (theme: Theme) => ({
  slot: {
    alignItems: 'center' as const,
  },
  photo: {
    alignSelf: 'center' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: theme.color.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.color.photoOutline,
  },
  save: {
    position: 'absolute' as const,
    top: 0,
  },
  text: {
    marginTop: space.sm,
  },
  top: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    gap: space.sm,
  },
  maker: {
    ...type.labelStrong,
    color: theme.color.text,
    flexShrink: 1,
  },
  line: {
    ...type.label,
    color: theme.color.text,
  },
  meta: {
    ...type.label,
    color: theme.color.textMuted,
  },
  dealerRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.xs,
    flexShrink: 2,
  },
  dealer: {
    ...type.caption,
    color: theme.color.textMuted,
    flexShrink: 1,
    textAlign: 'right' as const,
  },
});
