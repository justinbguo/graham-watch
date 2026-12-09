import { Screen } from '@/components/ui';
import { BuyFeed } from '@/features/feed/BuyFeed';

export { TabErrorBoundary as ErrorBoundary } from '@/components/ErrorState';

export default function Buy() {
  return (
    <Screen inTabs width="window">
      <BuyFeed />
    </Screen>
  );
}
