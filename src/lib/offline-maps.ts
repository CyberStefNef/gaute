import { useEffect, useSyncExternalStore } from 'react';
import { focusManager, onlineManager } from '@tanstack/react-query';
import { createMapDownloads } from './map-downloads';
import { mapFiles } from './map-files';

export const offlineMaps = createMapDownloads(mapFiles);
export function useOfflineMaps() {
  const state = useSyncExternalStore(
    offlineMaps.subscribe,
    offlineMaps.getSnapshot,
    offlineMaps.getSnapshot,
  );
  useEffect(() => {
    const recover = () => {
      if (onlineManager.isOnline() && focusManager.isFocused()) void offlineMaps.recover();
    };
    const unsubscribeOnline = onlineManager.subscribe((online) => {
      if (online) recover();
    });
    const unsubscribeFocus = focusManager.subscribe((focused) => {
      if (focused) recover();
    });
    void offlineMaps.initialize();
    return () => {
      unsubscribeOnline();
      unsubscribeFocus();
    };
  }, []);
  return state;
}
