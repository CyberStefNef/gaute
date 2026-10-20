import { useCallback, useMemo, useSyncExternalStore } from 'react';
import type { SharedValue } from 'react-native-reanimated';
import { useCompanionMotion } from '@gaute/companion-engine/react-native';
import type { GautePresence } from '@/lib/gaute-presence';
import { gauteRoamBounds } from '@/lib/gaute-roaming';
import { readGauteSurfaces } from '@/lib/gaute-world';

export function useGauteRoaming({
  presence,
  x,
  y,
  surface,
  enabled,
  interactive,
  width,
  height,
  top,
  bottom,
  revision,
}: {
  presence: GautePresence;
  x: SharedValue<number>;
  y: SharedValue<number>;
  surface: string;
  enabled: boolean;
  interactive: boolean;
  width: number;
  height: number;
  top: number;
  bottom: number;
  revision: number;
}) {
  const bounds = useMemo(
    () => gauteRoamBounds(width, height, top, bottom),
    [width, height, top, bottom],
  );
  const readSurfaces = useCallback(
    () => readGauteSurfaces(presence.world, surface),
    [presence, surface],
  );
  const worldVersion = useSyncExternalStore(
    presence.world.subscribe,
    presence.world.getVersion,
    presence.world.getVersion,
  );
  const result = useCompanionMotion({
    x,
    y,
    bounds,
    enabled,
    interactive,
    readSurfaces,
    revision: `${surface}:${revision}:${worldVersion}`,
    behavior: presence.behavior,
    owner: surface,
    scrollSource: presence.world.getScroll(surface),
  });
  return {
    ...result,
    bounds,
    motion: result.motion
      ? {
          ...result.motion,
          mode: result.motion.mode === 'fall' ? ('jump' as const) : result.motion.mode,
          spot: result.motion.surface,
        }
      : undefined,
  };
}
