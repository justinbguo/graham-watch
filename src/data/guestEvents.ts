import * as Crypto from 'expo-crypto';
import { Dimensions, Platform } from 'react-native';

import { WIDE_BREAKPOINT } from '@/lib/design';
import { secureStorage } from '@/lib/secureStorage';
import { supabase } from '@/lib/supabase';

const GUEST_KEY = 'graham.guest.key';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type GuestSurface = 'buy' | 'browse' | 'wishlist';

let guestKey: Promise<string> | null = null;

function readGuestKey(): Promise<string> {
  guestKey ??= (async () => {
    const stored = await secureStorage.getItem(GUEST_KEY);
    if (stored && UUID.test(stored)) return stored;
    const next = Crypto.randomUUID();
    await secureStorage.setItem(GUEST_KEY, next);
    return next;
  })().catch((error: unknown) => {
    guestKey = null;
    throw error;
  });
  return guestKey;
}

function device(): string | null {
  if (Platform.OS === 'ios' || Platform.OS === 'android') return Platform.OS;
  if (Platform.OS !== 'web') return null;
  return Dimensions.get('window').width >= WIDE_BREAKPOINT ? 'web-desktop' : 'web-mobile';
}

export function logDealerOpen(watch: { id: string; dealerId: string }, surface: GuestSurface): void {
  const row = {
    id: Crypto.randomUUID(),
    kind: 'dealer_click',
    surface,
    occurred_at: new Date().toISOString(),
    listing_id: watch.id,
    dealer_id: watch.dealerId,
    exposure_id: null,
    position: null,
    dwell_ms: null,
    photo_index: null,
    filter: null,
    guest_key: null,
  };
  const kind = device();
  void readGuestKey()
    .then((key) =>
      supabase.rpc('log_guest_events', { p_guest_key: key, p_events: [row], ...(kind ? { p_device: kind } : {}) }),
    )
    .catch(() => undefined);
}
