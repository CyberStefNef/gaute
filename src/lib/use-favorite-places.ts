import { useEffect, useState, useSyncExternalStore } from 'react';
import { favoritePlacesStore } from './favorite-places';
import { readState, writeState } from './storage';
export function useFavoritePlaces() {
  const [store] = useState(() =>
    favoritePlacesStore({
      read: () => readState('favoritePlaces'),
      write: (value) => writeState('favoritePlaces', value),
    }),
  );
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  useEffect(() => {
    const refresh = () => {
      void store.refresh().catch(() => {});
    };
    void store
      .load()
      .then(refresh)
      .catch(() => {});
    if (typeof window === 'undefined' || !window.addEventListener) return;
    const changed = (event: StorageEvent) => {
      if (event.key === 'pils:favoritePlaces' || event.key === null) refresh();
    };
    window.addEventListener('storage', changed);
    window.addEventListener('focus', refresh);
    return () => {
      window.removeEventListener('storage', changed);
      window.removeEventListener('focus', refresh);
    };
  }, [store]);
  return { ...state, ...store };
}
