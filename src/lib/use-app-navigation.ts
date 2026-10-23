import { router, useNavigationContainerRef, type Href } from 'expo-router';
import { useCallback, useMemo } from 'react';
import { useGaute } from './gaute-context';
import { TAB_PATHS, tabForPath, type AppTab } from './navigation';

/** Router owns history. Mascot effects start beside navigation and are never awaited. */
export function useAppNavigation() {
  const gaute = useGaute();
  // Navigation handlers need the current location only when invoked. Subscribing
  // to usePathname here rerenders every card and button on each tab switch.
  const rootNavigation = useNavigationContainerRef();
  const open = useCallback(
    (href: Href, mode: 'push' | 'navigate' | 'replace' = 'push') => {
      const path = typeof href === 'string' ? href.split('?')[0] : href.pathname;
      const tab = tabForPath(path);
      const follow = gaute.stageNavigation(path);
      if (tab) {
        // Returning from a stack screen must remove it and reuse the tab tree.
        // navigate() from Account otherwise pushes another entire (tabs) route.
        const state = rootNavigation.getRootState();
        if (state?.routes[state.index]?.name === '(tabs)') router.navigate(href);
        else router.dismissTo(href);
      } else router[mode](href);
      follow();
    },
    [gaute, rootNavigation],
  );
  const back = useCallback(
    (fallback: Href = '/explore') => {
      gaute.cancelDeferred();
      if (router.canGoBack()) router.back();
      else router.replace(fallback);
    },
    [gaute],
  );
  return useMemo(
    () => ({
      open,
      back,
      prepare: () => gaute.requestPrepare(),
      selectTab: (tab: AppTab, navigate: () => void) => {
        const follow = gaute.stageNavigation(TAB_PATHS[tab]);
        navigate();
        follow();
      },
    }),
    [open, back, gaute],
  );
}
