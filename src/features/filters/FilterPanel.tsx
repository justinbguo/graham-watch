import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useRef, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { radius, space, type, type Theme } from '@/lib/design';
import { useTheme, useThemedStyles } from '@/providers/theme';

import {
  activeCount,
  ERA_PRESETS,
  mergeChosenFacets,
  NO_FILTERS,
  PRICE_PRESETS,
  SIZE_PRESETS,
  toggled,
  type FilterGroup,
  type Filters,
  type Preset,
} from './spec';
import type { Facet, Facets } from './useFacets';

const SHOWN = 10;

function Group({ title, children }: { title: string; children: ReactNode }) {
  const styles = useThemedStyles(panelStyles);
  return (
    <View style={styles.group}>
      <Text accessibilityRole="header" style={styles.title}>
        {title}
      </Text>
      {children}
    </View>
  );
}

function Chips({
  presets,
  chosen,
  onToggle,
}: {
  presets: Preset[];
  chosen: string[];
  onToggle: (id: string) => void;
}) {
  const styles = useThemedStyles(panelStyles);
  return (
    <View style={styles.chips}>
      {presets.map((preset) => {
        const selected = chosen.includes(preset.id);
        return (
          <Pressable
            key={preset.id}
            testID={`filter-${preset.id}`}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: selected }}
            onPress={() => onToggle(preset.id)}
            style={[styles.chip, selected && styles.chipOn]}>
            <Text style={[styles.chipText, selected && styles.chipTextOn]}>{preset.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function Choices({
  group,
  facets,
  chosen,
  limit,
  onToggle,
}: {
  group: FilterGroup;
  facets: Facet[];
  chosen: string[];
  limit: number;
  onToggle: (value: string) => void;
}) {
  const styles = useThemedStyles(panelStyles);
  const theme = useTheme();
  const [all, setAll] = useState(false);
  const shown = all
    ? facets
    : facets.filter((facet, index) => index < limit || chosen.includes(facet.value));
  return (
    <View>
      {shown.map((facet) => {
        const selected = chosen.includes(facet.value);
        return (
          <Pressable
            key={facet.value}
            testID={`filter-${group}-${facet.value}`}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: selected }}
            onPress={() => onToggle(facet.value)}
            style={styles.choice}>
            <MaterialCommunityIcons
              name={selected ? 'checkbox-marked' : 'checkbox-blank-outline'}
              size={type.label.fontSize + space.xs}
              color={selected ? theme.color.accent : theme.color.textMuted}
            />
            <Text numberOfLines={1} style={styles.choiceLabel}>
              {facet.label}
            </Text>
            <Text style={styles.count}>{facet.count}</Text>
          </Pressable>
        );
      })}
      {facets.length > shown.length || (all && facets.length > limit) ? (
        <Pressable accessibilityRole="button" onPress={() => setAll(!all)} style={styles.more}>
          <Text style={styles.moreText}>{all ? 'Show fewer' : `Show all ${facets.length}`}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function FilterPanel({
  filters,
  facets,
  onChange,
}: {
  filters: Filters;
  facets: Facets;
  onChange: (next: Filters) => void;
}) {
  const styles = useThemedStyles(panelStyles);
  const dealerLabels = useRef(new Map<string, string>());
  const brandLabels = useRef(new Map<string, string>());
  for (const facet of facets.dealers) dealerLabels.current.set(facet.value, facet.label);
  for (const facet of facets.brands) brandLabels.current.set(facet.value, facet.label);
  const dealers = mergeChosenFacets(facets.dealers, filters.dealers, dealerLabels.current);
  const brands = mergeChosenFacets(facets.brands, filters.brands, brandLabels.current);
  const toggle = (group: FilterGroup) => (value: string) => onChange(toggled(filters, group, value));
  return (
    <View testID="filter-panel">
      {activeCount(filters) > 0 ? (
        <Pressable
          testID="filter-clear"
          accessibilityRole="button"
          onPress={() => onChange(NO_FILTERS)}
          style={styles.clear}>
          <Text style={styles.clearText}>Clear filters</Text>
        </Pressable>
      ) : null}
      <Group title="Price">
        <Chips presets={PRICE_PRESETS} chosen={filters.prices} onToggle={toggle('prices')} />
      </Group>
      <Group title="Era">
        <Chips presets={ERA_PRESETS} chosen={filters.eras} onToggle={toggle('eras')} />
      </Group>
      <Group title="Case size">
        <Chips presets={SIZE_PRESETS} chosen={filters.sizes} onToggle={toggle('sizes')} />
      </Group>
      {dealers.length > 0 ? (
        <Group title="Shop">
          <Choices
            group="dealers"
            facets={dealers}
            chosen={filters.dealers}
            limit={SHOWN}
            onToggle={toggle('dealers')}
          />
        </Group>
      ) : null}
      {brands.length > 0 ? (
        <Group title="Brand">
          <Choices
            group="brands"
            facets={brands}
            chosen={filters.brands}
            limit={SHOWN}
            onToggle={toggle('brands')}
          />
        </Group>
      ) : null}
    </View>
  );
}

const panelStyles = (theme: Theme) => ({
  group: {
    marginBottom: space.lg,
  },
  title: {
    ...type.labelStrong,
    color: theme.color.text,
    marginBottom: space.sm,
  },
  chips: {
    flexDirection: 'row' as const,
    flexWrap: 'wrap' as const,
    gap: space.sm,
  },
  chip: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.color.border,
    borderRadius: radius.full,
    paddingVertical: space.xs,
    paddingHorizontal: space.md,
  },
  chipOn: {
    backgroundColor: theme.color.accent,
    borderColor: theme.color.accent,
  },
  chipText: {
    ...type.caption,
    color: theme.color.text,
  },
  chipTextOn: {
    color: theme.color.background,
  },
  choice: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.sm,
    paddingVertical: space.xs,
  },
  choiceLabel: {
    ...type.label,
    color: theme.color.text,
    flex: 1,
  },
  count: {
    ...type.caption,
    color: theme.color.textMuted,
  },
  more: {
    paddingVertical: space.xs,
  },
  moreText: {
    ...type.caption,
    color: theme.color.textMuted,
    textDecorationLine: 'underline' as const,
  },
  clear: {
    alignSelf: 'flex-start' as const,
    marginBottom: space.md,
  },
  clearText: {
    ...type.caption,
    color: theme.color.textMuted,
    textDecorationLine: 'underline' as const,
  },
});
