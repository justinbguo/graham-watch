import { Platform, Pressable, Text, View, type TextStyle, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Wordmark } from '@/components/Wordmark';
import { useDesktopContentWidth } from '@/lib/layout';
import { HIT_TARGET, layout, radius, size, space, type, type Theme } from '@/lib/design';
import { useThemedStyles } from '@/providers/theme';

type HeaderTabModel = {
  key: string;
  label: string;
  focused: boolean;
  badge?: number;
  accessibilityLabel?: string;
  onPress: () => void;
  onLongPress: () => void;
};

export function DesktopTabHeader({ tabs }: { tabs: HeaderTabModel[] }) {
  const styles = useThemedStyles(headerStyles);
  const insets = useSafeAreaInsets();
  const columnWidth = useDesktopContentWidth();

  return (
    <View
      style={[
        styles.shell,
        {
          paddingTop: insets.top + space.sm,
          paddingLeft: insets.left,
          paddingRight: insets.right,
        },
      ]}>
      <View style={styles.shellAlign}>
        <View style={[styles.column, { width: columnWidth }]}>
          <View style={styles.row}>
            <View style={styles.brand}>
              <Wordmark />
            </View>
            <View style={styles.navBand}>
              <View accessibilityRole="tablist" style={styles.nav}>
                {tabs.map((tab) => (
                  <HeaderTab key={tab.key} tab={tab} />
                ))}
              </View>
            </View>
          </View>
        </View>
      </View>
    </View>
  );
}

function HeaderTab({ tab }: { tab: HeaderTabModel }) {
  const styles = useThemedStyles(headerStyles);

  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected: tab.focused }}
      aria-selected={tab.focused}
      accessibilityLabel={tabLabel(tab)}
      onPress={tab.onPress}
      onLongPress={tab.onLongPress}
      style={({ pressed }) => [styles.tab, pressed && styles.pressed]}>
      <View style={[styles.pill, tab.focused && styles.pillActive]}>
        <Text style={[styles.pillLabel, tab.focused && styles.pillLabelActive]}>{tab.label}</Text>
        {tab.badge ? (
          <View style={[styles.badge, tab.focused && styles.badgeActive]} accessible={false}>
            <Text style={[styles.badgeCount, tab.focused && styles.badgeCountActive]} numberOfLines={1}>
              {tab.badge}
            </Text>
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}

function tabLabel(tab: HeaderTabModel) {
  const name = tab.accessibilityLabel ?? tab.label;
  return tab.badge ? `${name}, ${tab.badge}` : name;
}

const headerStyles = (theme: Theme) => ({
  shell: {
    width: '100%' as const,
    minHeight: layout.desktopHeader,
    backgroundColor: theme.color.background,
    borderBottomWidth: size.rule,
    borderBottomColor: theme.color.border,
    // `sticky` is not in React Native's position union. Without the
    // assertion, Platform.select types this style as a union and
    // StyleSheet.NamedStyles rejects it.
    ...(Platform.select({
      web: { position: 'sticky' as const, top: 0, zIndex: 10 },
      default: {},
    }) as ViewStyle),
  },
  shellAlign: {
    width: '100%' as const,
    alignItems: 'center' as const,
  },
  column: {
    width: '100%' as const,
    maxWidth: '100%' as const,
  },
  row: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    width: '100%' as const,
    minHeight: HIT_TARGET,
    gap: space.lg,
  },
  brand: {
    flexShrink: 0,
  },
  navBand: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row' as const,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
    paddingHorizontal: space.md,
  },
  nav: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    gap: space.md,
    flexShrink: 0,
    ...(Platform.select({
      web: { flexWrap: 'nowrap' as const },
      default: {},
    }) as ViewStyle),
  },
  tab: {
    minHeight: HIT_TARGET,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
  },
  pill: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    gap: space.xs,
    paddingHorizontal: space.md,
    minHeight: size.desktopNavPill,
    borderRadius: radius.full,
    backgroundColor: 'transparent',
  },
  pillActive: {
    backgroundColor: theme.color.accent,
  },
  pillLabel: {
    ...type.labelStrong,
    flexShrink: 0,
    color: theme.color.text,
    ...(Platform.select({
      web: { whiteSpace: 'nowrap' as const },
      default: {},
    }) as TextStyle),
  },
  pillLabelActive: {
    color: theme.color.onAccent,
  },
  badge: {
    minWidth: size.badge,
    height: size.badge,
    paddingHorizontal: space.xs,
    borderRadius: size.badge / 2,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: theme.color.badge,
  },
  badgeActive: {
    backgroundColor: theme.color.badge,
  },
  badgeCount: {
    ...type.badge,
    color: theme.color.onBadge,
  },
  badgeCountActive: {
    color: theme.color.onBadge,
  },
  pressed: {
    opacity: 0.72,
  },
});
