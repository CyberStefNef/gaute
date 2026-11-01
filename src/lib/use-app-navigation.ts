import { router, type Href } from 'expo-router';
import { useCallback, useMemo, useContext, createContext } from 'react';
import { useGaute } from './gaute-context';
import { sheetForPath, tabForPath, type AppTab } from './navigation';

export const ColdNavigationEntry = createContext(false);

/** Router owns history. Mascot effects start beside navigation and are never awaited. */
export function useAppNavigation() {
  const gaute = useGaute();
  const coldEntry = useContext(ColdNavigationEntry);
  const open = useCallback(
    (href: Href, mode: 'push' | 'navigate' | 'replace' = 'push') => {
      const path = typeof href === 'string' ? href.split('?')[0] : href.pathname;
      const tab = tabForPath(path),
        sheet = sheetForPath(path);
      if (tab) gaute.switchTab(tab);
      else if (sheet) gaute.interactWith(sheet);
      else if (path === '/account') gaute.interactWith('account');
      router[mode](href);
    },
    [gaute],
  );
  const back = useCallback(
    (fallback: Href = '/explore') => {
      if (coldEntry || !router.canGoBack()) router.replace(fallback);
      else router.back();
    },
    [coldEntry],
  );
  return useMemo(
    () => ({
      open,
      back,
      prepare: () => gaute.prepare(),
      beforeTab: (tab: AppTab) => gaute.switchTab(tab),
    }),
    [open, back, gaute],
  );
}
