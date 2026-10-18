import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { Platform, View } from 'react-native';
import { useColorScheme } from 'nativewind';
import * as SystemUI from 'expo-system-ui';
import { readState, writeState } from './storage';
import { THEME } from './theme';

export type AppearancePreference = 'system' | 'light' | 'dark';
export function appearancePreference(value: unknown): AppearancePreference {
  return value === 'light' || value === 'dark' ? value : 'system';
}
function initialPreference(): AppearancePreference {
  if (Platform.OS !== 'web' || typeof localStorage === 'undefined') return 'system';
  try {
    return appearancePreference(JSON.parse(localStorage.getItem('pils:appearance') || 'null'));
  } catch {
    return 'system';
  }
}
const AppearanceContext = createContext<{
  preference: AppearancePreference;
  setPreference: (value: AppearancePreference) => void;
  isDark: boolean;
  colors: typeof THEME.light;
} | null>(null);

export function AppearanceProvider({ children }: { children: React.ReactNode }) {
  const { colorScheme, setColorScheme } = useColorScheme();
  const applyScheme = useRef(setColorScheme);
  const [preference, updatePreference] = useState(initialPreference);
  const [ready, setReady] = useState(Platform.OS === 'web');
  const writes = useRef(Promise.resolve());
  const isDark = colorScheme === 'dark';
  const colors = THEME[isDark ? 'dark' : 'light'];
  useEffect(() => {
    if (Platform.OS === 'web') return;
    let active = true;
    void readState('appearance')
      .then((value) => {
        if (active) updatePreference(appearancePreference(value));
      })
      .catch(() => {})
      .finally(() => {
        if (active) setReady(true);
      });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    if (ready) applyScheme.current(preference);
  }, [preference, ready]);
  useEffect(() => {
    if (Platform.OS === 'web') {
      document.documentElement.classList.toggle('dark', isDark);
      document.documentElement.style.colorScheme = isDark ? 'dark' : 'light';
      document.body.style.backgroundColor = colors.background;
      document
        .querySelector('meta[name="theme-color"]')
        ?.setAttribute('content', colors.background);
    } else {
      void SystemUI.setBackgroundColorAsync(colors.background).catch(() => {});
    }
  }, [isDark, colors.background, preference]);
  function setPreference(value: AppearancePreference) {
    updatePreference(value);
    writes.current = writes.current.catch(() => {}).then(() => writeState('appearance', value));
    void writes.current.catch(() => {});
  }
  return (
    <AppearanceContext.Provider value={{ preference, setPreference, isDark, colors }}>
      <View className="flex-1 bg-background">{ready ? children : null}</View>
    </AppearanceContext.Provider>
  );
}
export function useAppTheme() {
  const context = useContext(AppearanceContext);
  if (!context) throw new Error('useAppTheme must be used inside AppearanceProvider');
  return context;
}
