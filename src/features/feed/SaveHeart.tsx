import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useState } from 'react';
import { Pressable } from 'react-native';

import { toggleSaved, useIsSaved } from '@/data/saved';
import { feed, HIT_TARGET } from '@/lib/design';
import { useTheme } from '@/providers/theme';

export function SaveHeart({ id }: { id: string }) {
  const theme = useTheme();
  const saved = useIsSaved(id);
  const [hovered, setHovered] = useState(false);
  const glow = hovered
    ? {
        textShadowColor: theme.color.onBarActive,
        textShadowOffset: { width: 0, height: 0 },
        textShadowRadius: feed.saveHoverGlow,
      }
    : undefined;
  return (
    <Pressable
      testID="feed-card-save"
      accessibilityRole="button"
      accessibilityLabel={saved ? 'Remove from wishlist' : 'Save'}
      accessibilityState={{ selected: saved }}
      onPress={() => void toggleSaved(id)}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={{ width: HIT_TARGET, height: HIT_TARGET, alignItems: 'center', justifyContent: 'center' }}>
      <MaterialCommunityIcons
        name="heart-outline"
        size={feed.saveIcon}
        color={saved ? theme.color.saved : hovered ? theme.color.onBarActive : theme.color.text}
        style={glow}
      />
    </Pressable>
  );
}
