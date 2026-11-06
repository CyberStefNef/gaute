import { router, useNavigationContainerRef, type Href } from 'expo-router';
import { useCallback, useContext, useMemo, createContext } from 'react';
import { useGaute } from './gaute-context';
import { applicationRoute, tabForPath } from './navigation';

export const ColdNavigationEntry = createContext(false);

/** Router owns history. Mascot effects start beside navigation and are never awaited. */
export function useAppNavigation() {
  const gaute = useGaute();
  const coldEntry = useContext(ColdNavigationEntry);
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
        if (applicationRoute(state?.routes[state.index])?.name === '(tabs)') router.navigate(href);
        else router.dismissTo(href);
      } else router[mode](href);
      follow();
    },
    [gaute, rootNavigation],
  );
  const back = useCallback(
    (fallback: Href = '/explore') => {
      gaute.cancelDeferred();
      if (coldEntry || !router.canGoBack()) router.replace(fallback);
      else router.back();
    },
    [coldEntry, gaute],
  );
  return useMemo(
    () => ({
      open,
      back,
      prepare: () => gaute.requestPrepare(),
    }),
    [open, back, gaute],
  );
}
