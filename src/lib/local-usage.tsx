import React, { createContext, useContext, useEffect, useState, useSyncExternalStore } from 'react';
import { usePathname } from 'expo-router';
import { readState, writeState } from './storage';
import { LocalUsage, LOCAL_USAGE_KEY } from './local-usage-policy';

const Context = createContext<LocalUsage | null>(null);
export function useLocalUsage() {
  const usage = useContext(Context);
  if (!usage) throw new Error('LocalUsageProvider is required');
  return usage;
}
export function LocalUsageProvider({ children }: { children: React.ReactNode }) {
  const [usage] = useState(
    () =>
      new LocalUsage({
        read: () => readState(LOCAL_USAGE_KEY),
        write: (data) => writeState(LOCAL_USAGE_KEY, data),
      }),
  );
  const { enabled, ready } = useSyncExternalStore(usage.subscribe, usage.snapshot, usage.snapshot);
  const pathname = usePathname();
  useEffect(() => {
    void usage.load();
  }, [usage]);
  useEffect(() => {
    if (ready && enabled) usage.screen(pathname);
  }, [usage, pathname, enabled, ready]);
  return <Context.Provider value={usage}>{children}</Context.Provider>;
}
