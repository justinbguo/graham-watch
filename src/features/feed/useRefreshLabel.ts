import { useEffect, useState } from 'react';

import { catalogueRefreshLabel, msUntilRefreshLabelChange } from './rows';

const MAX_TIMEOUT_MS = 2_147_483_647;

export function useRefreshLabel(refreshedAt: Date | null): string | null {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    if (!refreshedAt) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const arm = () => {
      const delay = msUntilRefreshLabelChange(refreshedAt, new Date());
      if (delay == null) return;
      timer = setTimeout(() => {
        setNow(new Date());
        arm();
      }, Math.min(delay + 50, MAX_TIMEOUT_MS));
    };
    arm();
    return () => {
      if (timer) clearTimeout(timer);
    };
  }, [refreshedAt]);

  return catalogueRefreshLabel(refreshedAt, now);
}
