import { Screen } from '@/components/ui';
import { Wishlist } from '@/features/feed/Wishlist';

export { TabErrorBoundary as ErrorBoundary } from '@/components/ErrorState';

export default function Saved() {
  return (
    <Screen title="Wishlist" inTabs width="window">
      <Wishlist />
    </Screen>
  );
}
