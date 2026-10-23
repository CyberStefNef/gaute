import { router, usePathname, type Href } from 'expo-router';
import { useCallback, useMemo } from 'react';
import { useGaute } from './gaute-context';
import { sheetForPath, tabForPath, type AppTab } from './navigation';

/** Router owns history. Mascot effects start beside navigation and are never awaited. */
export function useAppNavigation() {
  const gaute = useGaute();
  const currentPath = usePathname();
  const open = useCallback(
    (href: Href, mode: 'push' | 'navigate' | 'replace' = 'push') => {
      const path = typeof href === 'string' ? href.split('?')[0] : href.pathname;
      const tab = tabForPath(path),
        sheet = sheetForPath(path);
      if (tab) {
        gaute.switchTab(tab);
        // Returning from a stack screen must remove it and reuse the tab tree.
        // navigate() from Account otherwise pushes another entire (tabs) route.
        if (tabForPath(currentPath)) router.navigate(href);
        else router.dismissTo(href);
        return;
      } else if (sheet) gaute.interactWith(sheet);
      else if (path === '/account') gaute.interactWith('account');
      router[mode](href);
    },
    [gaute, currentPath],
  );
  const back = useCallback((fallback: Href = '/explore') => {
    if (router.canGoBack()) router.back();
    else router.replace(fallback);
  }, []);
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
