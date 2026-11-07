import { BACKEND_URL } from './backend-url';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { FunctionReference, FunctionArgs, FunctionReturnType } from 'convex/server';
import { getFunctionName, makeFunctionReference } from 'convex/server';
import { createSocialAuth } from './social-auth-client';
import type { SocialAuthRuntime } from './social-auth-runtime';
import type { PrivacyQueueState } from './social-privacy-queue';
import type { VisitJournalState } from './social-visit-journal';
import type { IdentityTransition } from './identity-transition';
import type { GuestSessionState } from './social-session';
import { readState } from './storage';

type Context = {
  state: GuestSessionState | null;
  busy: boolean;
  connect: () => Promise<SocialAuthRuntime | null>;
  /** Connect again and report why it failed: the network/service or the session. */
  reconnect: () => Promise<GuestSessionState>;
  requestDeletion: () => Promise<void>;
  identityRuntime: () => SocialAuthRuntime;
  transition: IdentityTransition | null;
  refreshTransition: () => Promise<void>;
  finishIdentityTransition: (personId: string, apply: () => Promise<void>) => Promise<void>;
  backend: SocialAuthRuntime | null;
  privacyBackend: SocialAuthRuntime | null;
};
const SocialContext = createContext<Context | null>(null);
export function SocialProvider({ children }: { children: React.ReactNode }) {
  const runtime = useRef<SocialAuthRuntime | null>(null);
  const [state, setState] = useState<GuestSessionState | null>(null);
  const [backend, setBackend] = useState<SocialAuthRuntime | null>(null);
  const [privacyBackend, setPrivacyBackend] = useState<SocialAuthRuntime | null>(null);
  const [transition, setTransition] = useState<IdentityTransition | null>(null);
  const refreshTransition = useCallback(async () => {
    const pending = await readState<IdentityTransition>(
      `identityTransition:${new URL(BACKEND_URL).origin}`,
    );
    setTransition(pending);
    if (pending) {
      runtime.current?.close();
      setBackend(null);
      setPrivacyBackend(null);
    }
  }, []);
  const [busy, setBusy] = useState(false);
  const open = useCallback(async (): Promise<{
    runtime: SocialAuthRuntime | null;
    state: GuestSessionState;
  }> => {
    setBusy(true);
    try {
      runtime.current ||= createSocialAuth(BACKEND_URL);
      await runtime.current.preparePrivacy();
      setPrivacyBackend(runtime.current);
      const next = await runtime.current.connect();
      setState(next);
      setBackend(next.status === 'active' ? runtime.current : null);
      if (next.status !== 'active') {
        runtime.current.close();
        if (next.status === 'unavailable' && next.reason === 'storage') runtime.current = null;
      }
      return { runtime: next.status === 'active' ? runtime.current : null, state: next };
    } catch {
      runtime.current?.close();
      runtime.current = null;
      const failed = { status: 'unavailable', reason: 'storage' } as const;
      setState(failed);
      setBackend(null);
      return { runtime: null, state: failed };
    } finally {
      setBusy(false);
    }
  }, []);
  const connect = useCallback(async () => (await open()).runtime, [open]);
  const reconnect = useCallback(async () => (await open()).state, [open]);
  const identityRuntime = useCallback(() => {
    runtime.current ||= createSocialAuth(BACKEND_URL);
    return runtime.current;
  }, []);
  const finishIdentityTransition = useCallback(
    async (personId: string, apply: () => Promise<void>) => {
      const value = identityRuntime();
      setBackend(null);
      setPrivacyBackend(null);
      await value.completeIdentityTransition(personId, apply);
      await refreshTransition();
      value.close();
      runtime.current = null;
      await connect();
    },
    [connect, identityRuntime, refreshTransition],
  );
  const requestDeletion = useCallback(async () => {
    runtime.current ||= createSocialAuth(BACKEND_URL);
    try {
      await runtime.current.preparePrivacy();
      await runtime.current.deleteData();
    } finally {
      const key = `socialDeletion:${new URL(BACKEND_URL).origin}`;
      if (await readState(key)) {
        runtime.current.close();
        setBackend(null);
        setPrivacyBackend(null);
        setState({ status: 'recovery-required', reason: 'deletion-requested' });
      }
    }
  }, []);
  useEffect(() => {
    let alive = true;
    // Establish or restore the private guest session in the background. The
    // coordinator still fences lost credentials, deletion and pending identity
    // transitions; initialization never chooses a sharing audience or a name.
    void Promise.resolve()
      .then(refreshTransition)
      .then(() => {
        if (alive) return connect();
      })
      .catch(() => {
        if (alive) setState({ status: 'unavailable', reason: 'storage' });
      });
    return () => {
      alive = false;
    };
  }, [connect, refreshTransition]);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    const changed = (event: StorageEvent) => {
      if (event.key?.startsWith('pils:identityTransition:')) void refreshTransition();
    };
    window.addEventListener('storage', changed);
    return () => window.removeEventListener('storage', changed);
  }, [refreshTransition]);
  useEffect(() => () => runtime.current?.close(), []);
  useEffect(() => {
    if (!backend) return;
    const timer = setInterval(() => {
      void backend.flushPrivacy();
    }, 10_000);
    return () => clearInterval(timer);
  }, [backend]);
  useEffect(() => {
    if (!backend) return;
    const timer = setInterval(() => {
      void backend
        .mutation(makeFunctionReference<'mutation'>('people:heartbeat'), {})
        .catch(() => {});
    }, 10 * 60000);
    return () => clearInterval(timer);
  }, [backend]);
  const value = useMemo(
    () => ({
      state,
      busy,
      connect,
      reconnect,
      requestDeletion,
      identityRuntime,
      transition,
      refreshTransition,
      finishIdentityTransition,
      backend,
      privacyBackend,
    }),
    [
      state,
      busy,
      connect,
      reconnect,
      requestDeletion,
      identityRuntime,
      transition,
      refreshTransition,
      finishIdentityTransition,
      backend,
      privacyBackend,
    ],
  );
  return <SocialContext.Provider value={value}>{children}</SocialContext.Provider>;
}
export function useSocial() {
  const value = useContext(SocialContext);
  if (!value) throw Error('SocialProvider is required.');
  return value;
}
export function useSocialQuery<F extends FunctionReference<'query'>>(
  ref: F,
  args: FunctionArgs<F>,
  enabled = true,
) {
  const { backend } = useSocial();
  const [result, setResult] = useState<{
    backend: SocialAuthRuntime | null;
    key: string;
    name: string;
    data: FunctionReturnType<F> | undefined;
    error: string;
  }>({ backend: null, key: '', name: '', data: undefined, error: '' });
  const key = JSON.stringify(args);
  const name = getFunctionName(ref);
  useEffect(() => {
    if (!backend || !enabled) return;
    return backend.watch(
      makeFunctionReference<'query', FunctionArgs<F>, FunctionReturnType<F>>(name),
      JSON.parse(key),
      (value) => setResult({ backend, name, key, data: value, error: '' }),
      (error) => setResult({ backend, name, key, data: undefined, error: error.message }),
    );
  }, [backend, name, key, enabled]);
  return enabled && result.backend === backend && result.name === name && result.key === key
    ? result
    : { data: undefined, error: '' };
}

const emptyPrivacy: PrivacyQueueState = { ready: false, pending: [], saving: false, error: '' };
export function useSocialPrivacy() {
  const { privacyBackend: backend } = useSocial();
  const subscribe = useCallback(
    (changed: () => void) => backend?.subscribePrivacy(changed) ?? (() => {}),
    [backend],
  );
  const snapshot = useCallback(
    () => backend?.getPrivacy()?.getSnapshot() ?? emptyPrivacy,
    [backend],
  );
  return useSyncExternalStore(subscribe, snapshot, () => emptyPrivacy);
}

export function useLastGhost() {
  const { privacyBackend } = useSocial();
  const subscribe = useCallback(
    (changed: () => void) => privacyBackend?.subscribePrivacy(changed) ?? (() => {}),
    [privacyBackend],
  );
  const snapshot = useCallback(() => privacyBackend?.getGhostSnapshot() ?? null, [privacyBackend]);
  return useSyncExternalStore(subscribe, snapshot, () => null);
}
export function useLastIntent() {
  const { privacyBackend } = useSocial();
  const subscribe = useCallback(
    (changed: () => void) => privacyBackend?.subscribePrivacy(changed) ?? (() => {}),
    [privacyBackend],
  );
  const snapshot = useCallback(() => privacyBackend?.getIntentSnapshot() ?? null, [privacyBackend]);
  return useSyncExternalStore(subscribe, snapshot, () => null);
}

const emptyVisits: VisitJournalState = {
  version: 1,
  revision: 0,
  entries: [],
  pending: [],
  ready: false,
  saving: false,
  syncing: false,
  error: '',
};
export function useVisitJournal() {
  const { privacyBackend } = useSocial();
  const subscribe = useCallback(
    (changed: () => void) => privacyBackend?.subscribePrivacy(changed) ?? (() => {}),
    [privacyBackend],
  );
  const snapshot = useCallback(
    () => privacyBackend?.getVisitJournal()?.getSnapshot() ?? emptyVisits,
    [privacyBackend],
  );
  return useSyncExternalStore(subscribe, snapshot, () => emptyVisits);
}
