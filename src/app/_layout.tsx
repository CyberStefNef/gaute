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
import { CatalogueProvider } from '@/lib/catalogue-provider';
import { QueryProvider } from '@/lib/query-provider';
import { AnalyticsProvider } from '@/lib/analytics';
import { LocalUsageProvider } from '@/lib/local-usage';
import { CurrencyProvider } from '@/lib/currency-context';
import { LanguageProvider } from '@/lib/language';
import { UpdateBanner } from '@/components/update-banner';
import { OfflineSetup } from '@/components/offline-setup';
import { GauteProvider } from '@/lib/gaute-context';
import { GauteCompanion } from '@/components/gaute-companion';
import { BrowseProvider } from '@/lib/browse-context';
import { SHEET_ROUTES } from '@/lib/navigation';

export const unstable_settings = { anchor: '(tabs)' };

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
            <CatalogueProvider>
              <StoreProvider>
                <GauteProvider>
                  <BrowseProvider>
                    <StatusBar style={isDark ? 'light' : 'dark'} />
                    <Stack
                      screenOptions={{
                        headerShown: false,
                        contentStyle: { backgroundColor: colors.background },
                      }}
                    >
                      <Stack.Screen name="index" options={{ animation: 'none' }} />
                      <Stack.Screen name="(tabs)" dangerouslySingular />
                      {SHEET_ROUTES.map((name) => (
                        <Stack.Screen
                          key={name}
                          name={name}
                          options={{
                            presentation: 'transparentModal',
                            animation: 'none',
                            gestureEnabled: false,
                            contentStyle: { backgroundColor: 'transparent' },
                          }}
                        />
                      ))}
                      {(
                        [
                          'account',
                          'group-safety',
                          'settings',
                          'notifications',
                          'queue-map',
                          'scan',
                          'join',
                          'venue/[id]',
                        ] as const
                      ).map((name) => (
                        <Stack.Screen key={name} name={name} />
                      ))}
                    </Stack>
                    <NotificationObserver />
                    <NotificationPrompt />
                    <UpdateBanner />
                    <OfflineSetup />
                    <PortalHost />
                    <GauteCompanion />
                  </BrowseProvider>
                </GauteProvider>
              </StoreProvider>
            </CatalogueProvider>
          </QueryProvider>
        </LocalUsageProvider>
      </AnalyticsProvider>
    </SafeAreaProvider>
  );
}
