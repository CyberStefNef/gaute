import '../../global.css';
import { NotificationPrompt } from '@/components/notification-prompt';
import { NotificationObserver } from '@/components/notification-observer';
import React from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { PortalHost } from '@rn-primitives/portal';
import { AppearanceProvider, useAppTheme } from '@/lib/appearance';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ProfileProvider } from '@/lib/profile';
import { StoreProvider } from '@/lib/store';
import { QueryProvider } from '@/lib/query-provider';
import { AnalyticsProvider } from '@/lib/analytics';
import { LocalUsageProvider } from '@/lib/local-usage';
import { CurrencyProvider } from '@/lib/currency-context';
import { LanguageProvider } from '@/lib/language';
import { UpdateBanner } from '@/components/update-banner';
import { OfflineSetup } from '@/components/offline-setup';

export { AppErrorBoundary as ErrorBoundary } from '@/components/app-error-boundary';

export default function Layout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <LanguageProvider>
        <AppearanceProvider>
          <CurrencyProvider>
            <ProfileProvider>
              <AppLayout />
            </ProfileProvider>
          </CurrencyProvider>
        </AppearanceProvider>
      </LanguageProvider>
    </GestureHandlerRootView>
  );
}
function AppLayout() {
  const { isDark, colors } = useAppTheme();
  return (
    <SafeAreaProvider>
      <AnalyticsProvider>
        <LocalUsageProvider>
          <QueryProvider>
            <StoreProvider>
              <StatusBar style={isDark ? 'light' : 'dark'} />
              <Stack
                screenOptions={{
                  headerShown: false,
                  contentStyle: { backgroundColor: colors.background },
                }}
              >
                <Stack.Screen name="index" />
                <Stack.Screen name="scan" options={{ presentation: 'modal' }} />
                <Stack.Screen name="venue/[id]" options={{ presentation: 'modal' }} />
                <Stack.Screen name="account" options={{ presentation: 'modal' }} />
                <Stack.Screen name="about" options={{ presentation: 'modal' }} />
              </Stack>
              <NotificationObserver />
              <NotificationPrompt />
              <UpdateBanner />
              <OfflineSetup />
              <PortalHost />
            </StoreProvider>
          </QueryProvider>
        </LocalUsageProvider>
      </AnalyticsProvider>
    </SafeAreaProvider>
  );
}
