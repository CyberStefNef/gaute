import { useEffect, useSyncExternalStore } from 'react';
import { focusManager, onlineManager } from '@tanstack/react-query';
import { createMapDownloads } from './map-downloads';
import { mapFiles } from './map-files';
import { CITY_IDS } from './cities';
import { useCitiesRevision } from './use-cities-revision';

export const offlineMaps = createMapDownloads(mapFiles);
export function useOfflineMaps() {
  const citiesRevision = useCitiesRevision();
  const state = useSyncExternalStore(
    offlineMaps.subscribe,
    offlineMaps.getSnapshot,
    offlineMaps.getSnapshot,
  );
  useEffect(() => {
    const recover = () => {
      if (onlineManager.isOnline() && focusManager.isFocused()) void offlineMaps.recover(CITY_IDS);
    };
    const unsubscribeOnline = onlineManager.subscribe((online) => {
      if (online) recover();
    });
    const unsubscribeFocus = focusManager.subscribe((focused) => {
      if (focused) recover();
    });
    void offlineMaps.initialize().then(recover);
    return () => {
      unsubscribeOnline();
      unsubscribeFocus();
    };
  }, [citiesRevision]);
  return state;
}
