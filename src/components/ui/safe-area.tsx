import type { PropsWithChildren } from 'react';
import { Platform, View } from 'react-native';
import {
  SafeAreaProvider,
  SafeAreaView as NativeSafeAreaView,
} from 'react-native-safe-area-context';
import { withUniwind } from 'uniwind';

export const SafeAreaView = withUniwind(NativeSafeAreaView);

export function ModalSafeAreaProvider({ children }: PropsWithChildren) {
  // Web modals retain React context through their portal. A nested provider
  // measures the slide-in transform as an inset and keeps that stale padding.
  // Native modals have their own window and need their own provider.
  return Platform.OS === 'web' ? (
    <View style={{ flex: 1 }}>{children}</View>
  ) : (
    <SafeAreaProvider>{children}</SafeAreaProvider>
  );
}
