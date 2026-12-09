import { useMemo } from 'react';
import { StyleSheet } from 'react-native';

import { theme, type Theme } from '@/lib/design';

export function useTheme(): Theme {
  return theme;
}

export function useThemedStyles<T extends StyleSheet.NamedStyles<T>>(
  factory: (theme: Theme) => T
): T {
  return useMemo(() => StyleSheet.create(factory(theme)), [factory]);
}
