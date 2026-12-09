import { useState } from 'react';
import { Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { inset, size, space, type, type Theme } from '@/lib/design';
import { useThemedStyles } from '@/providers/theme';

import { FilterPanel } from './FilterPanel';
import { activeCount, type Filters } from './spec';
import type { Facets } from './useFacets';

export function FilterSheet({
  filters,
  facets,
  onChange,
}: {
  filters: Filters;
  facets: Facets;
  onChange: (next: Filters) => void;
}) {
  const styles = useThemedStyles(sheetStyles);
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(false);
  const count = activeCount(filters);
  return (
    <>
      <Pressable
        testID="filter-open"
        accessibilityRole="button"
        onPress={() => setOpen(true)}
        style={styles.open}>
        <Text style={styles.openText}>{count > 0 ? `Filters · ${count}` : 'Filters'}</Text>
      </Pressable>
      <Modal visible={open} animationType="slide" onRequestClose={() => setOpen(false)}>
        <View style={[styles.sheet, { paddingTop: insets.top + space.md, paddingBottom: insets.bottom + space.md }]}>
          <View style={styles.bar}>
            <Text accessibilityRole="header" style={styles.heading}>
              Filters
            </Text>
            <Pressable testID="filter-done" accessibilityRole="button" onPress={() => setOpen(false)}>
              <Text style={styles.openText}>Done</Text>
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={styles.body}>
            <FilterPanel filters={filters} facets={facets} onChange={onChange} />
          </ScrollView>
        </View>
      </Modal>
    </>
  );
}

const sheetStyles = (theme: Theme) => ({
  open: {
    alignSelf: 'flex-start' as const,
    minHeight: size.controlMin,
    justifyContent: 'center' as const,
    marginHorizontal: inset.screen,
  },
  openText: {
    ...type.labelStrong,
    color: theme.color.text,
  },
  sheet: {
    flex: 1,
    backgroundColor: theme.color.background,
    paddingHorizontal: inset.screen,
  },
  bar: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    marginBottom: space.md,
  },
  heading: {
    ...type.title,
    color: theme.color.text,
  },
  body: {
    paddingBottom: space.xxl,
  },
});
