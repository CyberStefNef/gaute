import React, { createContext, useContext, useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import * as Haptics from 'expo-haptics';
import { useStore as useZustandStore } from 'zustand';
import { useProfile } from './profile';
import { useLocalUsage } from './local-usage';
import { createAppStore, sharedState, type AppState as SessionState } from './app-state';
import { restoreState } from './restore-state';
import { readState, writeState } from './storage';
import { GROUP_ACCESS_RECOVERY } from './credential-storage';
import { CITY_IDS, isCityId } from './cities';
import { useCitiesRevision } from './use-cities-revision';
import { publicPlannedBeer } from './public-prices';
import { SharedQueueSync } from './shared-queue';
import { useVenueVisibility } from './use-venue-visibility';

const Context = createContext<ReturnType<typeof createAppStore> | null>(null);
export function StoreProvider({ children }: { children: React.ReactNode }) {
  const citiesRevision = useCitiesRevision();
  const usage = useLocalUsage();
  const { profile } = useProfile();
  const profileName = useRef(profile.displayName);
  useEffect(() => {
    profileName.current = profile.displayName;
  }, [profile.displayName]);
  const visibility = useVenueVisibility();
  const planReadable = useRef(false);
  const savedCity = useRef<unknown>(null);
  const writes = useRef(Promise.resolve());
  const [shared] = useState(() => new SharedQueueSync(() => {}));
  // oxlint-disable-next-line react/refs -- The factory retains these callbacks for actions; it never reads the refs during render.
  const [store] = useState(() =>
    createAppStore({
      shared,
      readState,
      writeState,
      record: (event) => usage.record(event),
      profileName: () => profileName.current,
      onAdd: () => {
        if (Platform.OS !== 'web') void Haptics.selectionAsync().catch(() => {});
      },
      planReadable: () => planReadable.current,
      flushPlan: (plan) => {
        if (plan === undefined) return writes.current;
        const task = writes.current.catch(() => {}).then(() => writeState('plan', plan));
        writes.current = task;
        return task.then(() => {
          planReadable.current = true;
        });
      },
      flushVisibility: visibility.flushVenueVisibility,
      setShowRestrictedVenues: visibility.setShowRestrictedVenues,
    }),
  );
  const plan = useZustandStore(store, (state) => state.plan);
  const ready = useZustandStore(store, (state) => state.ready);
  const setStorageMessage = useCallback(
    (message: string) => {
      store.setState({ message });
    },
    [store],
  );
  useEffect(() => {
    store.setState({
      showRestrictedVenues: visibility.showRestrictedVenues,
      venueVisibilityError: visibility.venueVisibilityError,
    });
  }, [store, visibility.showRestrictedVenues, visibility.venueVisibilityError]);
  useEffect(() => {
    let active = true;
    void readState('city')
      .then((value) => {
        if (!active) return;
        savedCity.current = value;
        if (!store.getState().cityChosen && isCityId(value)) store.setState({ city: value });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [store]);
  useEffect(() => {
    if (!store.getState().cityChosen && isCityId(savedCity.current))
      store.setState({ city: savedCity.current });
    else if (!isCityId(store.getState().city)) store.setState({ city: CITY_IDS[0] });
  }, [citiesRevision, store]);
  useEffect(() => {
    shared.setListener((value) => {
      store.setState({
        ...sharedState(shared),
        ...(value ? { plan: value.map(publicPlannedBeer) } : {}),
      });
    });
    return () => {
      shared.setListener(null);
      shared.setActive(false);
    };
  }, [shared, store]);
  useEffect(() => {
    let live = true;
    const restore = async () => {
      const local = await restoreState(readState, false);
      if (!live) return;
      planReadable.current = local.planReadable;
      if (!local.planReadable)
        setStorageMessage(
          'Saved plan could not be read. This session’s personal edits cannot be saved; your stored plan is preserved.',
        );
      if (local.plan) store.setState({ plan: local.plan.map(publicPlannedBeer) });
      try {
        await shared.hydrate();
        if (!live) return;
        store.setState(sharedState(shared));
        void readState<unknown[]>(GROUP_ACCESS_RECOVERY)
          .then((recovery) => {
            if (live && recovery?.length)
              setStorageMessage(
                'Some saved group access could not be restored. Your saved plan is kept on this device. Reopen an invite to join again.',
              );
          })
          .catch(() => {});
      } catch {
        if (live)
          setStorageMessage(
            'Could not restore saved groups. Your stored data is preserved. Restart the app or reopen your invite to try again.',
          );
      }
    };
    void restore()
      .catch(() => {
        planReadable.current = false;
        if (live)
          setStorageMessage(
            'Could not restore Tonight. Your stored plan is preserved; this session’s personal edits cannot be saved.',
          );
      })
      .finally(() => {
        if (live) store.setState({ ready: true });
      });
    return () => {
      live = false;
    };
  }, [shared, store, setStorageMessage]);
  useEffect(() => {
    if (ready && planReadable.current && plan === store.getState().plan)
      writes.current = writes.current
        .catch(() => {})
        .then(() => writeState('plan', plan))
        .catch(() =>
          setStorageMessage(
            'Could not save Tonight on this device. Keep the app open and check available storage.',
          ),
        );
  }, [plan, ready, setStorageMessage, store]);
  useEffect(() => {
    if (!ready) return;
    const browser =
      Platform.OS === 'web' && typeof document !== 'undefined' && typeof window !== 'undefined';
    const foreground = () =>
      browser
        ? document.visibilityState !== 'hidden' && navigator.onLine !== false
        : AppState.currentState == null || AppState.currentState === 'active';
    const update = () => shared.setActive(foreground());
    const online = () => {
      if (foreground()) shared.recover();
      update();
    };
    update();
    const sub = AppState.addEventListener('change', update);
    if (browser) {
      document.addEventListener('visibilitychange', update);
      window.addEventListener('online', online);
      window.addEventListener('offline', update);
    }
    return () => {
      sub.remove();
      if (browser) {
        document.removeEventListener('visibilitychange', update);
        window.removeEventListener('online', online);
        window.removeEventListener('offline', update);
      }
      shared.setActive(false);
    };
  }, [ready, shared]);
  return <Context.Provider value={store}>{children}</Context.Provider>;
}
export function useStore<T>(select: (state: SessionState) => T): T {
  const store = useContext(Context);
  if (!store) throw new Error('StoreProvider missing');
  return useZustandStore(store, select);
}
