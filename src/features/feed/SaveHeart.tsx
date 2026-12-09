import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { Pressable } from 'react-native';

import { toggleSaved, useIsSaved } from '@/data/saved';
import { feed, HIT_TARGET } from '@/lib/design';
import { useTheme } from '@/providers/theme';

export function SaveHeart({ id }: { id: string }) {
  const theme = useTheme();
  const saved = useIsSaved(id);
  return (
    <Pressable
      testID="feed-card-save"
      accessibilityRole="button"
      accessibilityLabel={saved ? 'Remove from wishlist' : 'Save'}
      accessibilityState={{ selected: saved }}
      onPress={() => void toggleSaved(id)}
      style={{ width: HIT_TARGET, height: HIT_TARGET, alignItems: 'center', justifyContent: 'center' }}>
      <MaterialCommunityIcons
        name="heart-outline"
        size={feed.saveIcon}
        color={saved ? theme.color.saved : theme.color.text}
      />
    </Pressable>
  );
}
