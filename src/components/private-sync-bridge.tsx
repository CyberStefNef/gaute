import { useShallow } from 'zustand/react/shallow';
import { uniqueId } from '@/lib/unique-id';
import { BACKEND_URL } from '@/lib/backend-url';
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { makeFunctionReference } from 'convex/server';
import { useAppTheme } from '@/lib/appearance';
import { useTranslation } from '@/lib/language';
import { useStore } from '@/lib/store';
import { useSocial } from '@/lib/social-context';
import { readState, writeState } from '@/lib/storage';
import { identityStorageLock } from '@/lib/identity-storage-lock';
import {
  privateLocalRecovery,
  privateLocalLock,
  hasPrivateLocalEdits,
  PrivateLocalEditConflict,
} from '@/lib/private-local-edits';
import {
  privateSyncClient,
  type PrivateSyncClient,
  type SyncStatus,
} from '@/lib/private-sync-client';
import { type PrivateSyncState } from '@/lib/private-sync-state';
import { isCityId } from '@/lib/cities';
import { privateRecoveryVersions } from '@/lib/private-recovery-versions';
import { privateSyncVersions, type PrivateSyncVersion } from '@/lib/private-sync-versions';
import {
  flushPrivateLocalEdits,
  markPrivateLocalReplacement,
  bindPrivateLocalOwner,
  assertPrivateLocalOwner,
} from '@/lib/private-local-coordination';

const SyncContext = createContext<PrivateSyncClient | null>(null);
const idle: SyncStatus = {
  enabled: false,
  busy: false,
  revision: 0,
  conflict: false,
  error: '',
  lastSyncedAt: null,
};
export function PrivateSyncBridge({ children }: { children: React.ReactNode }) {
  const { backend, state } = useSocial(),
    store = useStore(
      useShallow((state) => ({
        city: state.city,
        favoritePlaces: state.favoritePlaces,
        flushSettings: state.flushSettings,
        privatePlan: state.privatePlan,
        ready: state.ready,
        replaceFavorites: state.replaceFavorites,
        replacePrivatePlan: state.replacePrivatePlan,
        setCity: state.setCity,
        setShowRestrictedVenues: state.setShowRestrictedVenues,
        showRestrictedVenues: state.showRestrictedVenues,
      })),
    ),
    appearance = useAppTheme(),
    language = useTranslation();
  const latest = useRef({ store, appearance, language });
  useEffect(() => {
    latest.current = { store, appearance, language };
  }, [store, appearance, language]);
  const personId = state?.status === 'active' ? state.personId : null;
  const currentScope = useRef({ backend, personId });
  useLayoutEffect(() => {
    currentScope.current = { backend, personId };
    if (personId) bindPrivateLocalOwner(personId);
  }, [backend, personId]);
  const [instance, setInstance] = useState<{
    personId: string;
    backend: NonNullable<typeof backend>;
    client: PrivateSyncClient;
  } | null>(null);
  const client =
    instance?.personId === personId && instance?.backend === backend ? instance.client : null;
  useEffect(() => {
    if (!backend || !personId) return;
    let alive = true;
    let stopped = false;
    const assertActive = () => {
      if (
        !alive ||
        stopped ||
        currentScope.current.backend !== backend ||
        currentScope.current.personId !== personId
      )
        throw Error('The selected profile changed. Synchronization stopped.');
    };
    const key = `privateSync:${new URL(BACKEND_URL).origin}:${personId}`;
    async function capture(): Promise<PrivateSyncState> {
      assertActive();
      const { store, appearance, language } = latest.current;
      await Promise.all([
        store.flushSettings(),
        appearance.flushPreference(),
        language.flushPreference(),
      ]);
      await backend!.getVisitJournal()?.refresh?.();
      const data: PrivateSyncState = {
        version: 1,
        favorites: (await readState<string[]>('favoritePlaces')) ?? store.favoritePlaces,
        plan: await store.privatePlan(),
        settings: {
          appearance:
            (await readState<PrivateSyncState['settings']['appearance']>('appearance')) ??
            appearance.preference,
          language:
            (await readState<PrivateSyncState['settings']['language']>('language')) ??
            language.preference,
          city: (await readState<string>('city')) ?? store.city,
          showRestrictedVenues:
            (await readState<boolean>('show-restricted-venues')) ?? store.showRestrictedVenues,
        },
        audience: backend!.getVisitJournal()?.getSnapshot().audiencePreference ?? 'private',
      };
      assertActive();
      return data;
    }
    async function preserve(data: PrivateSyncState) {
      assertActive();
      await privateSyncVersions(key + ':drafts', { read: readState, write: writeState }).preserve(
        data,
      );
    }
    const recovery = privateLocalRecovery(
      key,
      privateRecoveryVersions(key, {
        read: readState,
        write: writeState,
        lock: identityStorageLock,
      }),
    );
    function replacement() {
      // Keep the originating store while a retired coordinator drains. Never
      // look through latest.current after an asynchronous local write.
      const { store, appearance, language } = latest.current;
      return async (value: PrivateSyncState, verify: () => void) => {
        if (!isCityId(value.settings.city))
          throw Error('Select an available city before restoring these settings.');
        await markPrivateLocalReplacement();
        await store.replacePrivatePlan(value.plan);
        verify();
        await store.replaceFavorites(value.favorites ?? []);
        verify();
        appearance.setPreference(value.settings.appearance, true);
        language.setPreference(value.settings.language, true);
        store.setCity(value.settings.city, true);
        store.setShowRestrictedVenues(value.settings.showRestrictedVenues, true);
        await backend!.getVisitJournal()?.setAudiencePreference(value.audience, true);
        verify();
        await Promise.all([
          store.flushSettings(),
          appearance.flushPreference(),
          language.flushPreference(),
        ]);
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        verify();
      };
    }
    const nextClient = privateSyncClient({
      read: () => readState(key),
      write: (value) => writeState(key, value),
      capture,
      assertActive,
      lock: async (work) => {
        await flushPrivateLocalEdits();
        return identityStorageLock(privateLocalLock(BACKEND_URL), () =>
          identityStorageLock(key, async () => {
            if (alive && !stopped) await assertPrivateLocalOwner(personId);
            return work();
          }),
        );
      },
      unique: () => uniqueId(),
      remote: () =>
        backend.query(makeFunctionReference<'query'>('privateSync:read'), {
          expectedPersonId: personId,
        }),
      upload: ({ operationId, revision, data }) =>
        backend.mutation(makeFunctionReference<'mutation'>('privateSync:write'), {
          operationId,
          expectedRevision: revision,
          data,
          expectedPersonId: personId,
        }),
      preserve,
      prepare: recovery.prepare,
      async recover() {
        assertActive();
        const replace = replacement();
        return recovery.recover((value) => replace(value, assertActive));
      },
      release: recovery.release,
      async apply(data) {
        const replace = replacement();
        let original: PrivateSyncState;
        await recovery.apply(
          async () => (original = await capture()),
          async () => {
            await preserve(original);
            const check = () => {
              assertActive();
              if (hasPrivateLocalEdits()) throw new PrivateLocalEditConflict();
            };
            check();
            await replace(data, check);
          },
          // Replay is the projected, already checkpointed snapshot, including
          // the original targets. A failed restore retains it for the next run.
          (value) => replace(value, () => {}),
        );
      },
    });
    const stop = () => {
      stopped = true;
      return nextClient.stop();
    };
    const unregister = backend.registerPrivateSyncStop(stop);
    void nextClient
      .load()
      .then(() => {
        if (alive) setInstance({ personId, backend, client: nextClient });
      })
      .catch(() => {});
    return () => {
      alive = false;
      void unregister().catch(() => {});
    };
  }, [backend, personId]);
  useEffect(() => {
    if (!client || !store.ready) return;
    const run = () => void client.sync();
    run();
    const timer = setInterval(run, 15_000);
    return () => clearInterval(timer);
  }, [client, store.ready]);
  return <SyncContext.Provider value={client}>{children}</SyncContext.Provider>;
}
export function usePrivateSync() {
  const client = useContext(SyncContext);
  const status = useSyncExternalStore(
    client?.subscribe ?? (() => () => {}),
    client?.getSnapshot ?? (() => idle),
    () => idle,
  );
  return { client, status };
}

export function useSyncVersions() {
  const { state } = useSocial();
  const personId = state?.status === 'active' ? state.personId : null;
  const key = personId ? `privateSync:${new URL(BACKEND_URL).origin}:${personId}:drafts` : null;
  const [rows, setRows] = useState<{
    key: string;
    versions: PrivateSyncVersion[];
  } | null>(null);
  async function refresh() {
    if (key)
      await identityStorageLock(privateLocalLock(BACKEND_URL), async () => {
        const versions = await privateSyncVersions(key, {
          read: readState,
          write: writeState,
        }).read();
        setRows({ key, versions });
      });
  }
  return {
    versions: rows?.key === key ? rows.versions : [],
    refresh,
    async remove(id: string) {
      if (!key) return;
      await identityStorageLock(privateLocalLock(BACKEND_URL), () =>
        identityStorageLock(key.replace(/:drafts$/, ''), () =>
          privateSyncVersions(key, { read: readState, write: writeState }).remove(id),
        ),
      );
      await refresh();
    },
  };
}
