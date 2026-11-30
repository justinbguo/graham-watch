import { Text, View } from 'react-native';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';

import { fieldChrome, radius, size, space, type, type Theme } from '@/lib/theme';
import { useTheme, useThemedStyles } from '@/providers/theme';

export function DeckKeyGuide() {
  const styles = useThemedStyles(guideStyles);
  const theme = useTheme();
  const glyph = (name: 'arrow-left' | 'arrow-right' | 'arrow-up' | 'arrow-down') => (
    <View style={styles.cap}>
      <MaterialCommunityIcons name={name} size={size.iconSmall} color={theme.color.ink} />
    </View>
  );

  return (
    <View
      accessibilityLabel="Left passes and shows the next watch. Right saves and shows the next watch. Up and down change the photo. Recommendations improve over time."
      style={styles.guide}>
      <View style={styles.row}>
        <View style={styles.item}>
          {glyph('arrow-left')}
          <Text style={styles.label}>Pass / next watch</Text>
        </View>
        <View style={styles.item}>
          {glyph('arrow-right')}
          <Text style={styles.label}>Save / next watch</Text>
        </View>
        <View style={styles.item}>
          {glyph('arrow-up')}
          {glyph('arrow-down')}
          <Text style={styles.label}>Photos</Text>
        </View>
      </View>
      <Text style={styles.note}>Recommendations improve over time.</Text>
    </View>
  );
}

const guideStyles = (theme: Theme) => ({
  guide: {
    gap: space.sm,
  },
  row: {
    flexDirection: 'row' as const,
    flexWrap: 'wrap' as const,
    gap: space.sm,
  },
  item: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.xs,
  },
  cap: {
    ...fieldChrome(theme),
    width: size.keyCap,
    height: size.keyCap,
    borderRadius: radius.sm,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  label: {
    ...type.caption,
    color: theme.color.text,
  },
  note: {
    ...type.caption,
    color: theme.color.textMuted,
  },
});
