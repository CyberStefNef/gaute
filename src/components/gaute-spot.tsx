import { useState } from 'react';
import { usePathname } from 'expo-router';
import { useCompanionSurface } from '@gaute/companion-engine/react-native';
import type { GauteTab } from '@/lib/gaute-presence';

/**
 * Optional semantics for an automatically measured surface in a tab's scope.
 * Rows such as price cards call this several times each, so it must not
 * subscribe to navigation: a pathname subscription re-rendered every mounted
 * row on every navigation.
 */
export function useGauteSpot(label: string, action: (() => void) | undefined, tab: GauteTab) {
  return useCompanionSurface({ label, action, scope: tab });
}

/** A surface scoped to the route it first mounted on, such as a screen header. */
export function useGauteRouteSpot(label: string, action?: () => void) {
  const path = usePathname();
  const [route] = useState(path);
  return useCompanionSurface({ label, action, scope: route });
}
