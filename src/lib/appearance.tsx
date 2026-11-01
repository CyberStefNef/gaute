import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { Platform, View } from 'react-native';
import { Uniwind, useUniwind } from 'uniwind';
import * as SystemUI from 'expo-system-ui';
import { readState, writeState } from './storage';
import { THEME } from './theme';
import { privateLocalEdit } from './private-local-edits';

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
  setPreference: (value: AppearancePreference, synchronized?: boolean) => void;
  flushPreference: () => Promise<void>;
  isDark: boolean;
  colors: typeof THEME.light;
} | null>(null);

export function AppearanceProvider({ children }: { children: React.ReactNode }) {
  const { theme } = useUniwind();
  const [preference, updatePreference] = useState(initialPreference);
  const [ready, setReady] = useState(Platform.OS === 'web');
  const writes = useRef(Promise.resolve());
  const revision = useRef(0);
  const isDark = theme === 'dark';
  const colors = THEME[isDark ? 'dark' : 'light'];
  useEffect(() => {
    if (Platform.OS === 'web') return;
    let active = true;
    const request = revision.current;
    void readState('appearance')
      .then((value) => {
        if (active && request === revision.current) updatePreference(appearancePreference(value));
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
    if (ready) Uniwind.setTheme(preference);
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
  function setPreference(value: AppearancePreference, synchronized = false) {
    const apply = () => {
      ++revision.current;
      updatePreference(value);
      writes.current = writes.current
        .catch(() => {})
        .then(async () => {
          await writeState('appearance', value);
          if ((await readState('appearance')) !== value)
            throw Error('Your appearance preference could not be saved.');
        });
      void writes.current.catch(() => {});
      return writes.current;
    };
    if (synchronized) apply();
    else
      privateLocalEdit(
        apply,
        (data) => ({
          ...data,
          settings: { ...data.settings, appearance: value },
        }),
        { settings: { appearance: preference } },
      );
  }
  return (
    <AppearanceContext.Provider
      value={{ preference, setPreference, flushPreference: () => writes.current, isDark, colors }}
    >
      <View className="flex-1 bg-background">{ready ? children : null}</View>
    </AppearanceContext.Provider>
  );
}
export function useAppTheme() {
  const context = useContext(AppearanceContext);
  if (!context) throw new Error('useAppTheme must be used inside AppearanceProvider');
  return context;
}
