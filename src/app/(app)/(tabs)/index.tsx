import { Centered, Message, Screen } from '@/components/ui';

export { TabErrorBoundary as ErrorBoundary } from '@/components/ErrorState';

export default function Buy() {
  return (
    <Screen title="Buy" inTabs>
      <Centered>
        <Message text="The watches are on their way." />
      </Centered>
    </Screen>
  );
}
