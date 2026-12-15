import { Screen } from '@/components/ui';
import { CatalogueFeed } from '@/features/feed/CatalogueFeed';

export { TabErrorBoundary as ErrorBoundary } from '@/components/ErrorState';

export default function NewTab() {
  return (
    <Screen inTabs width="window">
      <CatalogueFeed dated />
    </Screen>
  );
}
