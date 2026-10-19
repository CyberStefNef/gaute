import { useState } from 'react';
import { usePathname } from 'expo-router';
import { useCompanionSurface } from '@gaute/companion-engine/react-native';
import type { GauteTab } from '@/lib/gaute-presence';

/** Optional semantics for an automatically measured surface. */
export function useGauteSpot(label: string, action?: () => void, tab?: GauteTab) {
  const path = usePathname();
  const [route] = useState(path);
  return useCompanionSurface({ label, action, scope: tab ?? route });
}
