import { useEffect, useState } from 'react';
import { AppState, Platform } from 'react-native';

import { catalogueToday, msUntilNextCatalogueDay } from './rows';

const MAX_TIMEOUT_MS = 2_147_483_647;

export function useCatalogueClock(): Date {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;

    const sync = () => {
      const next = new Date();
      setNow((current) => (catalogueToday(next) === catalogueToday(current) ? current : next));
    };

    const arm = () => {
      if (timer) clearTimeout(timer);
      const delay = Math.min(msUntilNextCatalogueDay(new Date()) + 250, MAX_TIMEOUT_MS);
      timer = setTimeout(() => {
        sync();
        arm();
      }, delay);
    };

    arm();

    if (Platform.OS === 'web') {
      const onFocus = () => {
        sync();
        arm();
      };
      const onVisibility = () => {
        if (typeof document !== 'undefined' && document.visibilityState === 'visible') onFocus();
      };
      if (typeof window !== 'undefined') window.addEventListener('focus', onFocus);
      if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);
      return () => {
        if (timer) clearTimeout(timer);
        if (typeof window !== 'undefined') window.removeEventListener('focus', onFocus);
        if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
      };
    }

    const subscription = AppState.addEventListener('change', (status) => {
      if (status === 'active') {
        sync();
        arm();
      }
    });
    return () => {
      if (timer) clearTimeout(timer);
      subscription.remove();
    };
  }, []);

  return now;
}
