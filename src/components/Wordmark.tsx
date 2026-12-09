import { Text } from 'react-native';

import { size, space, type, type Theme } from '@/lib/design';
import { useThemedStyles } from '@/providers/theme';

export function Wordmark() {
  const styles = useThemedStyles(wordmarkStyles);

  return (
    <Text style={styles.name} accessibilityRole="header" accessibilityLabel="Graham">
      GRAHAM
    </Text>
  );
}

const wordmarkStyles = (theme: Theme) => ({
  name: {
    ...type.wordmarkHeader,
    color: theme.color.text,
    height: size.headerLogo,
    textAlignVertical: 'center' as const,
    flexShrink: 0,
    marginTop: -space.xs / 2,
  },
});
