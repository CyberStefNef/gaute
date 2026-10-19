import { useEffect, useSyncExternalStore } from 'react';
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
    void offlineMaps.initialize();
  }, []);
  return state;
}
