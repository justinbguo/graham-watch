import { type PropsWithChildren } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  controlText,
  inset,
  layout,
  radius,
  size,
  space,
  stack,
  type,
  type LayoutWidth,
  type Theme,
} from '@/lib/design';
import { useDesktopColumnWidth, useIsDesktopWeb, useIsWide } from '@/lib/layout';
import { useThemedStyles } from '@/providers/theme';

/**
 * A centred column with a ceiling on its width. Insets come from
 * `useSafeAreaInsets`, and each has one owner: `inTabs` means the tab bar
 * already stands in the home-indicator strip, so the screen does not pad the
 * bottom. On desktop web the header names the tab, so the title is hidden.
 */
export function Screen({
  title,
  width = 'reading',
  inTabs = false,
  children,
}: PropsWithChildren<{ title?: string; width?: LayoutWidth | 'window'; inTabs?: boolean }>) {
  const styles = useThemedStyles(screenStyles);
  const isWide = useIsWide();
  const isDesktopWeb = useIsDesktopWeb();
  const desktopColumnWidth = useDesktopColumnWidth();
  const insets = useSafeAreaInsets();
  const inDesktopColumn = isDesktopWeb && inTabs;
  const padTop = inDesktopColumn ? 0 : insets.top;
  const padBottom = inTabs && !isWide && !isDesktopWeb ? 0 : insets.bottom;
  const showTitle = Boolean(title && !inDesktopColumn);

  const column = (
    <View style={[styles.column, inDesktopColumn ? styles.columnDesktop : null, width === 'window' ? null : { maxWidth: layout[width] }]}>
      {showTitle ? (
        <View style={styles.header}>
          <Text style={styles.title}>{title}</Text>
        </View>
      ) : null}
      {children}
    </View>
  );

  return (
    <View
      style={[
        styles.screen,
        { paddingTop: padTop, paddingBottom: padBottom, paddingLeft: insets.left, paddingRight: insets.right },
      ]}>
      {inDesktopColumn ? (
        <View style={styles.desktopShell}>
          <View style={[styles.desktopColumn, { width: desktopColumnWidth }]}>{column}</View>
        </View>
      ) : (
        column
      )}
    </View>
  );
}

export function Button({
  label,
  onPress,
  variant = 'solid',
}: {
  label: string;
  onPress: () => void;
  variant?: 'solid' | 'ghost';
}) {
  const styles = useThemedStyles(buttonStyles);

  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.base, variant === 'ghost' && styles.ghost, pressed && styles.pressed]}>
      <Text style={[styles.label, variant === 'ghost' && styles.labelGhost]}>{label}</Text>
    </Pressable>
  );
}

export function Message({ text, tone = 'muted' }: { text: string; tone?: 'muted' | 'error' }) {
  const styles = useThemedStyles(messageStyles);
  return <Text style={tone === 'error' ? styles.error : styles.muted}>{text}</Text>;
}

export function Centered({ children }: PropsWithChildren) {
  const styles = useThemedStyles(messageStyles);
  return <View style={styles.centered}>{children}</View>;
}

export function Spinner() {
  return (
    <Centered>
      <ActivityIndicator />
    </Centered>
  );
}

const screenStyles = (theme: Theme) => ({
  screen: {
    flex: 1,
    backgroundColor: theme.color.background,
  },
  desktopShell: {
    flex: 1,
    width: '100%' as const,
    alignItems: 'center' as const,
  },
  desktopColumn: {
    flex: 1,
    width: '100%' as const,
  },
  column: {
    flex: 1,
    width: '100%' as const,
    alignSelf: 'center' as const,
    paddingTop: space.md,
  },
  columnDesktop: {
    paddingTop: space.lg,
  },
  header: {
    paddingHorizontal: inset.screen,
    paddingBottom: space.lg,
  },
  title: {
    ...type.display,
    color: theme.color.text,
  },
});

const buttonStyles = (theme: Theme) => ({
  base: {
    backgroundColor: theme.color.accent,
    borderRadius: radius.full,
    paddingVertical: inset.controlY,
    // Half the height: the rounded end of a capsule covers anything closer
    // than that, and iOS clips to the curve.
    paddingHorizontal: size.controlMin / 2,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    minHeight: size.controlMin,
  },
  ghost: {
    backgroundColor: 'transparent',
  },
  pressed: {
    opacity: 0.72,
  },
  label: {
    ...controlText.label,
    textAlign: 'center' as const,
    color: theme.color.onAccent,
  },
  labelGhost: {
    color: theme.color.text,
  },
});

const messageStyles = (theme: Theme) => ({
  muted: {
    ...type.caption,
    color: theme.color.textMuted,
  },
  error: {
    ...type.caption,
    color: theme.color.danger,
  },
  centered: {
    flex: 1,
    alignItems: 'flex-start' as const,
    justifyContent: 'center' as const,
    padding: space.xxl,
    gap: stack.related,
  },
});
