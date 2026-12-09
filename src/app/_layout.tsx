import { useFonts } from 'expo-font';
import {
  DefaultTheme as NavigationLightTheme,
  SplashScreen,
  Stack,
  ThemeProvider as NavigationThemeProvider,
} from 'expo-router';
import Head from 'expo-router/head';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo } from 'react';
import { Platform } from 'react-native';

import { track } from '@/lib/analytics';
import { haasFonts } from '@/lib/fonts';
import { installErrorReporter } from '@/lib/report';
import { applySystemChrome } from '@/lib/systemChrome';
import { bindVisibleViewport } from '@/lib/visibleViewport';
import { QueryProvider } from '@/providers/query';
import { hideScrollbars } from '@/lib/webScrollbars';
import { useTheme } from '@/providers/theme';

installErrorReporter();
if (Platform.OS === 'web') {
  bindVisibleViewport();
  hideScrollbars();
}
track('app_open');

SplashScreen.preventAutoHideAsync();

export { RootErrorBoundary as ErrorBoundary } from '@/components/ErrorState';

export default function RootLayout() {
  return (
    <>
      <Head>
        <title>Graham.Watch</title>
      </Head>
      <QueryProvider>
        <SplashScreenController />
        <Chrome />
      </QueryProvider>
    </>
  );
}

function SplashScreenController() {
  const [fontLoaded, fontError] = useFonts(haasFonts);
  if (fontLoaded || fontError) SplashScreen.hide();
  return null;
}

function Chrome() {
  const theme = useTheme();

  useEffect(() => {
    applySystemChrome(theme);
  }, [theme]);

  const navigationTheme = useMemo(
    () => ({
      ...NavigationLightTheme,
      colors: {
        ...NavigationLightTheme.colors,
        background: theme.color.background,
        card: theme.color.surface,
        text: theme.color.text,
        border: theme.color.border,
        primary: theme.color.text,
      },
    }),
    [theme],
  );

  return (
    <NavigationThemeProvider value={navigationTheme}>
      <StatusBar style="dark" />
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="(app)" />
      </Stack>
    </NavigationThemeProvider>
  );
}
