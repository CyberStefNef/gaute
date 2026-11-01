import { useState, type ReactNode } from 'react';
import { usePathname, useRootNavigationState } from 'expo-router';
import { primaryNavigationEntry, tabForPath } from '@/lib/navigation';
import { ColdNavigationEntry } from '@/lib/use-app-navigation';

/** A generated tab anchor is not a destination the user previously visited. */
export function AppNavigationOrigin({ children }: { children: ReactNode }) {
  const path = usePathname();
  const root = useRootNavigationState();
  const entry = primaryNavigationEntry(path, root?.routes[root.index ?? 0]);
  const [initial, setInitial] = useState(entry);
  if (!initial && entry) setInitial(entry);
  const cold = Boolean(initial && !tabForPath(initial.path) && initial.key === entry?.key);
  return <ColdNavigationEntry.Provider value={cold}>{children}</ColdNavigationEntry.Provider>;
}
