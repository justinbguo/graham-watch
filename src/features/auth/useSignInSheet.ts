import { router, useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';

import { closeScreen } from '@/lib/closeScreen';
import { useSession } from '@/providers/session';

import { abandonPendingSave, declinePendingSave, type SignInReason } from './guest';

/**
 * A document unload is not a dismiss. The email link replaces the page, and
 * the next document still needs the held save.
 */
export function useSignInSheet(): { reason: SignInReason; dismiss: () => void } {
  const { isSignedIn } = useSession();
  const param = useLocalSearchParams<{ reason?: string }>().reason;
  const reason: SignInReason = param === 'save' ? 'save' : 'action';

  useEffect(() => {
    if (isSignedIn) closeScreen(router);
  }, [isSignedIn]);

  useEffect(() => {
    if (reason !== 'save' || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    let unloading = false;
    const markUnloading = () => {
      unloading = true;
    };
    const onPop = () => {
      if (!unloading) abandonPendingSave();
    };
    window.addEventListener('beforeunload', markUnloading);
    window.addEventListener('pagehide', markUnloading);
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('beforeunload', markUnloading);
      window.removeEventListener('pagehide', markUnloading);
      window.removeEventListener('popstate', onPop);
    };
  }, [reason]);

  return {
    reason,
    dismiss: () => {
      if (reason === 'save') declinePendingSave();
      closeScreen(router);
    },
  };
}
