import React, { useEffect, useState } from 'react';
import { AppState, Platform } from 'react-native';
import {
  focusManager,
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query';
import * as Network from 'expo-network';

// The browser's offline event may have happened before this page loaded.
// Seed Query before any observer mounts so reconnecting resumes paused work.
if (Platform.OS === 'web' && typeof navigator !== 'undefined')
  onlineManager.setOnline(navigator.onLine !== false);

if (Platform.OS !== 'web') {
  onlineManager.setEventListener((setOnline) => {
    let receivedEvent = false;
    let active = true;
    const update = (state: Network.NetworkState) => {
      if (active && state.isConnected !== undefined)
        setOnline(state.isConnected && state.isInternetReachable !== false);
    };
    const subscription = Network.addNetworkStateListener((state) => {
      receivedEvent = true;
      update(state);
    });
    void Network.getNetworkStateAsync()
      .then((state) => {
        if (!receivedEvent) update(state);
      })
      .catch(() => {});
    return () => {
      active = false;
      subscription.remove();
    };
  });
}

export function QueryProvider({ children }: { children: React.ReactNode }) {
  const [client] = useState(() => new QueryClient());
  useEffect(() => {
    if (Platform.OS === 'web') return;
    focusManager.setFocused(AppState.currentState === 'active');
    const subscription = AppState.addEventListener('change', (state) => {
      focusManager.setFocused(state === 'active');
    });
    return () => subscription.remove();
  }, []);
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
