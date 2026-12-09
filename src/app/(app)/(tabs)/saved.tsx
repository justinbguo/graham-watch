import { Centered, Message, Screen } from '@/components/ui';

export { TabErrorBoundary as ErrorBoundary } from '@/components/ErrorState';

export default function Saved() {
  return (
    <Screen title="Wishlist" inTabs width="wishlist">
      <Centered>
        <Message text="Saved watches appear here." />
      </Centered>
    </Screen>
  );
}
