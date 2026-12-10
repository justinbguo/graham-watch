import { Image } from 'expo-image';
import { useState } from 'react';

import { radius, type Theme } from '@/lib/design';
import { useThemedStyles } from '@/providers/theme';

export function DealerIcon({ uri, size }: { uri: string | null; size: number }) {
  const styles = useThemedStyles(iconStyles);
  // Track the failed URL so a recycled row does not inherit another shop's error.
  const [broken, setBroken] = useState<string | null>(null);

  if (!uri || broken === uri) return null;

  return (
    <Image
      testID="dealer-icon"
      source={{ uri }}
      style={[styles.icon, { width: size, height: size }]}
      contentFit="contain"
      onError={() => setBroken(uri)}
      accessible={false}
    />
  );
}

const iconStyles = (theme: Theme) => ({
  icon: {
    borderRadius: radius.sm,
    backgroundColor: theme.color.surface,
    flexShrink: 0,
  },
});
