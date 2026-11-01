import React, { createContext, useContext, useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import * as Haptics from 'expo-haptics';
import { useStore as useZustandStore } from 'zustand';
import { useProfile } from './profile';
import { useLocalUsage } from './local-usage';
import { useAppTheme } from './appearance';
import { useTranslation } from './language';
import {
  createAppStore,
  sharedState,
  type AppState as SessionState,
  type LocalActions,
} from './app-state';
import { restoreState } from './restore-state';
import { readState, writeState } from './storage';
import { GROUP_ACCESS_RECOVERY } from './credential-storage';
import { CITY_IDS, isCityId } from './cities';
import { useCitiesRevision } from './use-cities-revision';
import { publicPlannedBeer } from './public-prices';
import { SharedQueueSync } from './shared-queue';
import { useVenueVisibility } from './use-venue-visibility';
import { useFavoritePlaces } from './use-favorite-places';
import { archiveIdentity, readIdentityArchive } from './identity-local-state';
import {
  privateLocalEdit,
  privateLocalEditAsync,
  privateLocalLock,
  flushPrivateLocalRecovery,
} from './private-local-edits';
import { identityStorageLock } from './identity-storage-lock';
import { canonicalVenueId } from './venue-id';
import {
  configurePrivateLocalStorage,
  bindPrivateLocalOwnerFromStorage,
  bindPrivateLocalOwner,
  coordinatePrivateLocalSystem,
  flushPrivateLocalEdits,
  assertPrivateLocalOwner,
} from './private-local-coordination';
import { BACKEND_URL } from './backend-url';
import type { PlannedBeer } from './domain';

configurePrivateLocalStorage({
  origin: new URL(BACKEND_URL).origin,
  read: readState,
  write: writeState,
  lock: identityStorageLock,
});

const sameValue = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
async function writeVerified(key: string, value: unknown, failure: string) {
  await writeState(key, value);
  if (!sameValue(await readState(key), value)) throw new Error(failure);
}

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
  const favorites = useFavoritePlaces();
  const appearance = useAppTheme();
  const language = useTranslation();
  // Actions outlive renders; they always read the latest providers from here.
  const providers = useRef({ favorites, appearance, language, visibility });
  useEffect(() => {
    providers.current = { favorites, appearance, language, visibility };
  });
  const planReadable = useRef(false);
  const planUnsaved = useRef(false);
  const savedCity = useRef<unknown>(null);
  const writes = useRef(Promise.resolve());
  const [shared] = useState(() => new SharedQueueSync(() => {}));
  // oxlint-disable-next-line react/refs -- The factory retains these callbacks for actions; it never reads the refs during render.
  const [store] = useState(() => {
    const message = (value: string) => created.setState({ message: value });
    const savePlan = async (plan: PlannedBeer[]) => {
      await writeVerified('personalPlan', plan, 'Your private plan could not be saved.');
      if (!shared.session)
        await writeVerified('plan', plan, 'Your private plan could not be saved.');
    };
    const editPlan = (next: PlannedBeer[] | ((plan: PlannedBeer[]) => PlannedBeer[])) => {
      const { ready, plan } = created.getState();
      if (!ready || !planReadable.current) {
        message('Saved plan could not be read. Your stored plan is preserved.');
        return;
      }
      // Show the edit immediately and keep it on failure; restart retries the save.
      const edited = typeof next === 'function' ? next(plan) : next;
      if (!shared.session) created.setState({ plan: edited });
      // Only user mutations project into private recovery. Group snapshots and
      // identity/hydration restores update the displayed plan independently.
      void privateLocalEditAsync(
        async (value) => {
          const saving = savePlan(value?.plan ?? edited);
          writes.current = saving;
          await saving;
          if (value?.plan && !shared.session) created.setState({ plan: value.plan });
          planUnsaved.current = false;
        },
        (value) => ({ ...value, plan: typeof next === 'function' ? next(value.plan) : next }),
        { plan },
      ).catch(() => {
        planUnsaved.current = true;
        message(
          'Could not save Tonight on this device. Keep the app open and check available storage.',
        );
      });
    };
    const flushSettings = async () => {
      const { favorites, visibility } = providers.current;
      const results = await Promise.allSettled([
        favorites.flush(),
        created.getState().flushCity(),
        visibility.flushVenueVisibility(),
      ]);
      for (const result of results) if (result.status === 'rejected') throw result.reason;
    };
    const local: Partial<LocalActions> = {
      toggleFavorite: (id) => {
        const { favorites } = providers.current;
        return privateLocalEditAsync(
          (value) => (value ? favorites.replace(value.favorites ?? []) : favorites.toggle(id)),
          (value) => {
            const places = value.favorites ?? [];
            const placeId = canonicalVenueId(id);
            return {
              ...value,
              favorites: places.includes(placeId)
                ? places.filter((place) => place !== placeId)
                : [...places, placeId].sort(),
            };
          },
          { favorites: favorites.places },
        );
      },
      replaceFavorites: (places) => providers.current.favorites.replace(places),
      flushSettings,
      privatePlan: async () =>
        (await readState<PlannedBeer[]>(shared.session ? 'personalPlan' : 'plan')) ?? [],
      replacePrivatePlan: async (next) => {
        await writes.current;
        const failure = 'Your private plan could not be saved. Retry local recovery.';
        await writeVerified('personalPlan', next, failure);
        if (shared.session) return;
        await writeVerified('plan', next, failure);
        created.setState({ plan: next });
      },
      archiveIdentity: async (origin, personId) => {
        // Ordinary setters acquire this same origin lock. Drain before entering it.
        await flushPrivateLocalEdits();
        await identityStorageLock(privateLocalLock(origin), async () => {
          await assertPrivateLocalOwner(personId);
          const { appearance, language } = providers.current;
          const results = await Promise.allSettled([
            flushSettings(),
            appearance.flushPreference(),
            language.flushPreference(),
          ]);
          for (const result of results) if (result.status === 'rejected') throw result.reason;
          await writes.current;
          await shared.flushForRestart();
          await archiveIdentity(
            origin,
            personId,
            (await readState<PlannedBeer[]>(shared.session ? 'personalPlan' : 'plan')) ??
              created.getState().plan,
            { readState, writeState },
          );
        });
      },
      restoreIdentity: async (origin, personId) => {
        await writes.current;
        const saved = await readIdentityArchive(origin, personId, { readState, writeState });
        await providers.current.favorites.replace(saved.favorites);
        const failure = 'Restored private plan could not be verified. Retry the saved transition.';
        await writeVerified('personalPlan', saved.plan, failure);
        await writeVerified('plan', saved.plan, failure);
        created.setState({ plan: saved.plan });
        await shared.restoreIdentitySession(saved.session, saved.groups);
        bindPrivateLocalOwner(personId);
        return saved.profile;
      },
      clearDeletedSocialData: () =>
        identityStorageLock(privateLocalLock(BACKEND_URL), async () => {
          await providers.current.favorites.replace([]);
          await shared.clearAfterPersonDeletion();
          await writes.current.catch(() => {});
          const failure = 'Your private plan could not be cleared. Retry local deletion.';
          await writeVerified('plan', [], failure);
          await writeVerified('personalPlan', [], failure);
          await writeState(GROUP_ACCESS_RECOVERY, []);
          created.setState({ plan: [] });
        }),
    };
    const created = createAppStore({
      shared,
      readState,
      writeState,
      record: (event) => usage.record(event),
      profileName: () => profileName.current,
      onAdd: () => {
        if (Platform.OS !== 'web') void Haptics.selectionAsync().catch(() => {});
      },
      planReadable: () => planReadable.current,
      flushPlan: async (plan) => {
        if (plan === undefined) {
          await flushPrivateLocalRecovery();
          if (!planUnsaved.current) return writes.current;
          await savePlan(created.getState().plan);
          planUnsaved.current = false;
          return;
        }
        const task = writes.current.catch(() => {}).then(() => writeState('plan', plan));
        writes.current = task;
        await task;
        planReadable.current = true;
      },
      flushVisibility: () => providers.current.visibility.flushVenueVisibility(),
      setShowRestrictedVenues: (value, synchronized) =>
        providers.current.visibility.setShowRestrictedVenues(value, synchronized),
      coordinate: coordinatePrivateLocalSystem,
      editPlan,
      savedPlan: async (displayed) => (await readState<PlannedBeer[]>('plan')) ?? displayed,
      privateEdit: privateLocalEdit,
      local,
    });
    return created;
  });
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
    store.setState({
      favoritePlaces: favorites.places,
      favoritesReady: favorites.ready,
      favoritesError: favorites.error,
    });
  }, [store, favorites.places, favorites.ready, favorites.error]);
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
      await bindPrivateLocalOwnerFromStorage();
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
const entireState = (state: SessionState) => state;
export function useStore(): SessionState;
export function useStore<T>(select: (state: SessionState) => T): T;
export function useStore<T>(select: (state: SessionState) => T = entireState as never) {
  const store = useContext(Context);
  if (!store) throw new Error('StoreProvider missing');
  return useZustandStore(store, select);
}
