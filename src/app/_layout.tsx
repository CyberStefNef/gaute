import "../../global.css";
import React from "react";
import { PortalHost } from "@rn-primitives/portal";
import { NAV_THEME } from "@/lib/theme";
import * as SystemUI from "expo-system-ui";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { StoreProvider } from "@/lib/store";
import { AnalyticsProvider } from "@/lib/analytics";
import { LocalUsageProvider } from "@/lib/local-usage";
void SystemUI.setBackgroundColorAsync(NAV_THEME.colors.background);

export default function Layout() {
  return (
    <SafeAreaProvider>
      <AnalyticsProvider>
        <LocalUsageProvider>
          <StoreProvider>
            <StatusBar style="dark" />
            <Stack
              screenOptions={{
                headerShown: false,
                contentStyle: { backgroundColor: NAV_THEME.colors.background },
              }}
            >
              <Stack.Screen name="index" />
              <Stack.Screen
                name="venue/[id]"
                options={{ presentation: "modal" }}
              />
              <Stack.Screen
                name="directory"
                options={{ presentation: "modal" }}
              />
              <Stack.Screen name="about" options={{ presentation: "modal" }} />
            </Stack>
            <PortalHost />
          </StoreProvider>
        </LocalUsageProvider>
      </AnalyticsProvider>
    </SafeAreaProvider>
  );
}
