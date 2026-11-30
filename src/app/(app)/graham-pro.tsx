import { router } from 'expo-router';

import { GrahamPaywall } from '@/features/subscriptions/GrahamPaywall';
import { closeScreen } from '@/lib/closeScreen';

export default function GrahamProScreen() {
  return <GrahamPaywall variant="standalone" onDone={() => closeScreen(router)} />;
}
