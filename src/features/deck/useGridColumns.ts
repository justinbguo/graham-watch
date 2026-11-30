import { useEffect, useState } from 'react';
import { Platform, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  gridColumnsFor,
  isGridColumnOption,
  parseDeckDisplay,
  type DeckDisplay,
} from '@/lib/gridColumns';
import { desktopGridColumns, useIsDesktopWeb, useIsWide } from '@/lib/layout';
import { secureStorage } from '@/lib/secureStorage';
import { layout } from '@/lib/theme';

const STORAGE_KEY = 'graham.grid-columns';

function readWebDisplay(): DeckDisplay | null {
  if (Platform.OS !== 'web' || typeof localStorage === 'undefined') return null;
  return parseDeckDisplay(localStorage.getItem(STORAGE_KEY));
}

export function useGridColumnChoice() {
  const [saved, setSaved] = useState<DeckDisplay | null>(readWebDisplay);
  const [loaded, setLoaded] = useState(Platform.OS === 'web');

  useEffect(() => {
    if (Platform.OS === 'web') return;
    void secureStorage.getItem(STORAGE_KEY).then((stored) => {
      setSaved(parseDeckDisplay(stored));
      setLoaded(true);
    });
  }, []);

  const chooseDisplay = (next: DeckDisplay) => {
    setSaved(next);
    setLoaded(true);
    void secureStorage.setItem(STORAGE_KEY, String(next));
  };

  const chosen = saved != null && isGridColumnOption(saved) ? saved : null;

  return {
    chosen,
    savedDisplay: loaded ? saved : null,
    displayLoaded: loaded,
    chooseDisplay,
  };
}

export function useDeckColumns() {
  const wide = useIsWide();
  const isDesktopWeb = useIsDesktopWeb();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { chosen, savedDisplay, displayLoaded, chooseDisplay } = useGridColumnChoice();
  const automatic = isDesktopWeb
    ? desktopGridColumns(width, insets.left, insets.right)
    : layout.gridColumns;
  const columns = gridColumnsFor(wide, automatic, chosen);
  const columnChoice = isGridColumnOption(columns) ? columns : layout.gridColumnsWeb;
  return { columns, columnChoice, savedDisplay, displayLoaded, chooseDisplay };
}
