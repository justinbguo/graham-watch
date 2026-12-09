import { router, type ErrorBoundaryProps } from 'expo-router';
import { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Button, Centered, Message, Screen } from '@/components/ui';
import { color, space, stack, type } from '@/lib/design';
import { captureException } from '@/lib/report';

/**
 * What a screen shows instead of vanishing.
 *
 * `retry` remounts the route, which is the only recovery a render error has:
 * the component tree is gone, but the query cache and the session survive, so
 * a second attempt usually draws. Reloading the app would cost both.
 *
 * The error text is development-only. "Cannot read property 'brand' of null"
 * tells a buyer nothing, and tells them Graham is broken rather than one watch.
 */
function leave() {
  // Dismiss closes a sheet. Replace rebuilds at the deck when that navigator
  // is the thing that failed. `router.back()` is not used: on a phone the
  // router's last-resort handler throws instead of popping.
  try {
    if (router.canDismiss()) {
      router.dismiss();
      return;
    }
  } catch {
    // fall through
  }
  try {
    router.replace('/');
  } catch {
    // Try again is the remaining control.
  }
}

function Fallback({ error, retry, inTabs }: ErrorBoundaryProps & { inTabs: boolean }) {
  useEffect(() => {
    captureException(error);
  }, [error]);

  return (
    <Screen title="Something broke" inTabs={inTabs}>
      <Centered>
        <Message text={__DEV__ ? error.message : 'This screen could not be drawn.'} tone="error" />
        <Button label="Try again" onPress={retry} />
        {/* The tab bar is still mounted under a tab crash, and a back control
            there only re-enters the screen that just failed. A sheet has no
            tab bar, so it needs its own way out. */}
        {inTabs ? null : <Button label="Close" variant="ghost" onPress={leave} />}
      </Centered>
    </Screen>
  );
}

export function ScreenErrorBoundary(props: ErrorBoundaryProps) {
  return <Fallback {...props} inTabs={false} />;
}

/**
 * Inside `(tabs)` the tab bar already stands in the home-indicator strip, so
 * the screen must not pay that inset twice. See the note on `Screen`.
 */
export function TabErrorBoundary(props: ErrorBoundaryProps) {
  return <Fallback {...props} inTabs />;
}

export function RootErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  useEffect(() => {
    captureException(error, { fatal: true });
  }, [error]);

  return (
    <View style={bare.screen}>
      <Text style={bare.title}>Graham could not start</Text>
      <Text style={bare.body}>
        {__DEV__ ? error.message : 'Something went wrong while opening the app.'}
      </Text>
      <Button label="Try again" onPress={retry} />
    </View>
  );
}

const bare = StyleSheet.create({
  screen: {
    flex: 1,
    alignItems: 'flex-start',
    justifyContent: 'center',
    padding: space.xxl,
    gap: stack.related,
    backgroundColor: color.background,
  },
  title: { ...type.title, color: color.text },
  body: { ...type.label, color: color.textMuted },
});
