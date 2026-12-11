import type { FeedSpec } from '../../data/feed.ts';

export type Preset = { id: string; label: string; min: number | null; max: number | null };

export const PRICE_PRESETS: Preset[] = [
  { id: 'under5k', label: 'Under $5k', min: null, max: 500_000 },
  { id: '5to15k', label: '$5k–15k', min: 500_000, max: 1_500_000 },
  { id: '15to50k', label: '$15k–50k', min: 1_500_000, max: 5_000_000 },
  { id: 'over50k', label: '$50k+', min: 5_000_000, max: null },
];

export const SIZE_PRESETS: Preset[] = [
  { id: 'small', label: '33–34mm', min: 33, max: 34 },
  { id: 'mid', label: '34–36mm', min: 34, max: 36 },
  { id: 'large', label: '36–39mm', min: 36, max: 39 },
  { id: 'xlarge', label: '39mm+', min: 39, max: null },
];

export const ERA_PRESETS: Preset[] = [
  { id: 'prewar', label: 'Pre-1950', min: null, max: 1949 },
  { id: 'fifties', label: '1950s', min: 1950, max: 1959 },
  { id: 'sixties', label: '1960s', min: 1960, max: 1969 },
  { id: 'seventies', label: '1970s', min: 1970, max: 1979 },
  { id: 'modern', label: '1980s+', min: 1980, max: null },
];

export type Filters = {
  brands: string[];
  dealers: string[];
  prices: string[];
  sizes: string[];
  eras: string[];
};

export type FilterGroup = keyof Filters;

export const NO_FILTERS: Filters = { brands: [], dealers: [], prices: [], sizes: [], eras: [] };

export function activeCount(filters: Filters): number {
  return Object.values(filters).reduce((sum, list) => sum + list.length, 0);
}

export function toggled(filters: Filters, group: FilterGroup, value: string): Filters {
  const current = filters[group];
  const next = current.includes(value) ? current.filter((item) => item !== value) : [...current, value];
  return { ...filters, [group]: next };
}

export function mergeChosenFacets<T extends { value: string; label: string; count: number }>(
  facets: readonly T[],
  chosen: readonly string[],
  labels: ReadonlyMap<string, string>,
): { value: string; label: string; count: number }[] {
  const present = new Set(facets.map((facet) => facet.value));
  const missing = chosen
    .filter((value) => !present.has(value))
    .map((value) => ({ value, label: labels.get(value) ?? value, count: 0 }));
  return missing.length ? [...facets, ...missing] : [...facets];
}

export function toFeedSpec(filters: Filters): FeedSpec | null {
  const spec: FeedSpec = {};
  if (filters.brands.length) spec.brands = [...filters.brands].sort();
  if (filters.dealers.length) spec.dealers = [...filters.dealers].sort();
  const bands = PRICE_PRESETS.filter((preset) => filters.prices.includes(preset.id));
  if (bands.length) spec.prices = bands.map(({ min, max }) => ({ min, max }));
  const sizes = SIZE_PRESETS.filter((preset) => filters.sizes.includes(preset.id));
  if (sizes.length) spec.sizes = sizes.map((preset) => preset.id);
  const eras = ERA_PRESETS.filter((preset) => filters.eras.includes(preset.id));
  if (eras.length) spec.eras = eras.map((preset) => preset.id);
  return Object.keys(spec).length ? spec : null;
}
