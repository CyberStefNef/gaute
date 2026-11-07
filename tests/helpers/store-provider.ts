import type { AccountNameProfile } from '../../src/lib/account-name';
import * as identityLocalState from '../../src/lib/identity-local-state';
import * as privateLocalEdits from '../../src/lib/private-local-edits';
import { identityStorageLock } from '../../src/lib/identity-storage-lock';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { createRequire } from 'node:module';
import * as cities from '../../src/lib/cities';
import * as publicPrices from '../../src/lib/public-prices';
import * as tonight from '../../src/lib/tonight';
import * as venueAccess from '../../src/lib/venue-access';
import { restoreState } from '../../src/lib/restore-state';
import { createAppStore, sharedState } from '../../src/lib/app-state';
import {
  clientCatalogue,
  clientCatalogueInBackground,
  emptyCatalogue,
} from '../../src/lib/client-catalogue';
import {
  CityCatalogues,
  catalogueOptions,
  catalogueRequest,
  publishCatalogue,
  refreshCatalogue,
  type CityCatalogueDeps,
} from '../../src/lib/catalogue-query';
import { QueryObserver, type QueryClient } from '@tanstack/react-query';
import type { Catalogue, PlannedBeer } from '../../src/lib/domain';
import type { SharedSession } from '../../src/lib/shared-protocol';
import { canonicalVenueId } from '../../src/lib/venue-id';
import * as privateLocalCoordination from '../../src/lib/private-local-coordination';
import type { favoritePlacesStore } from '../../src/lib/favorite-places';

const NO_PLACES: string[] = [];
const transform = (file: string) =>
  transformSync(readFileSync(file, 'utf8'), { loader: 'tsx', jsx: 'automatic', format: 'cjs' })
    .code;
const code = transform('src/lib/store.tsx');
const catalogueCode = transform('src/lib/catalogue-provider.tsx');

// Execute the actual Provider with a small hook runner. This exercises async
// effect ordering and successive renders without installing a native renderer.
export function mountStore(
  options: {
    state?: Record<string, unknown>;
    actualSettings?: boolean;
    identityRuntime?: any;
    finishIdentityTransition?: (owner: string, apply: () => Promise<void>) => Promise<void>;
    queryData?: Catalogue;
    autoFetch?: boolean;
    sharedHydration?: Promise<unknown>;
    sharedPlan?: PlannedBeer[];
    shared?: boolean;
    onCache?: (value: Catalogue) => void;
    refreshed?: Catalogue;
    refreshError?: boolean;
    failCatalogueWrites?: boolean;
    failPersonalPlanWrites?: boolean;
    read?: (key: string) => Promise<unknown>;
    write?: (key: string, value: unknown) => Promise<void>;
    onRender?: () => void;
    /**
     * Run the Providers against an actual QueryClient (observers, retries,
     * offline pauses) instead of the minimal Query stand-in.
     */
    queryClient?: QueryClient;
    /** Wrap the loader's own dependencies, e.g. to observe requests or delay idle work. */
    loaderDeps?: (deps: CityCatalogueDeps) => CityCatalogueDeps;
    replaceFavorites?: () => Promise<void>;
    favoriteStore?: ReturnType<typeof favoritePlacesStore>;
    runtime?: {
      edits: typeof privateLocalEdits;
      coordination: typeof privateLocalCoordination;
      lock: typeof identityStorageLock;
      evaluate: (code: string, require: (name: string) => unknown, module: any) => void;
    };
  } = {},
) {
  const hooks: any[] = [];
  const writes: [string, unknown][] = [];
  let index = 0;
  let mounted = true;
  let scheduled = false;
  let queryData = options.queryData;
  let appStore: ReturnType<typeof createAppStore>;
  let catalogueStatus: any;
  let fetching = false;
  let observedQuery: ReturnType<typeof catalogueOptions> | undefined;
  let effects: (() => void)[] = [];
  const equal = (a: unknown[] | undefined, b: unknown[] | undefined) =>
    !!a && !!b && a.length === b.length && a.every((item, i) => Object.is(item, b[i]));
  const schedule = () => {
    if (scheduled || !mounted) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      if (mounted) render();
    });
  };
  const contexts = new Map<unknown, any>();
  const react = {
    createContext: () => ({ Provider: Symbol('Context') }),
    useContext: (context: { Provider: unknown }) => contexts.get(context.Provider),
    useState: (initial: any) => {
      const slot = index++;
      if (!(slot in hooks))
        hooks[slot] = { value: typeof initial === 'function' ? initial() : initial };
      return [
        hooks[slot].value,
        (next: any) => {
          const value = typeof next === 'function' ? next(hooks[slot].value) : next;
          if (!Object.is(value, hooks[slot].value)) {
            hooks[slot].value = value;
            schedule();
          }
        },
      ];
    },
    useRef: (initial: unknown) => {
      const slot = index++;
      return hooks[slot] ?? (hooks[slot] = { current: initial });
    },
    useMemo: (make: () => unknown, deps: unknown[]) => {
      const slot = index++;
      if (!hooks[slot] || !equal(hooks[slot].deps, deps)) hooks[slot] = { value: make(), deps };
      return hooks[slot].value;
    },
    useCallback: (fn: unknown, deps: unknown[]) => react.useMemo(() => fn, deps),
    useSyncExternalStore: (
      subscribe: (listener: () => void) => () => void,
      read: () => unknown,
    ) => {
      react.useEffect(() => subscribe(schedule), [subscribe]);
      return read();
    },
    useEffect: (effect: () => (() => void) | undefined, deps: unknown[]) => {
      const slot = index++;
      if (hooks[slot] && equal(hooks[slot].deps, deps)) return;
      effects.push(() => {
        hooks[slot]?.cleanup?.();
        hooks[slot] = { deps, cleanup: effect() };
      });
    },
  };
  const state = options.state ?? {};
  const storage = {
    readState: async (key: string) => (options.read ? options.read(key) : (state[key] ?? null)),
    writeState: async (key: string, value: unknown) => {
      if (key.startsWith('catalogue') && options.failCatalogueWrites) throw Error('Disk full');
      if (key === 'personalPlan' && options.failPersonalPlanWrites) throw Error('Disk full');
      await options.write?.(key, value);
      writes.push([key, structuredClone(value)]);
      state[key] = structuredClone(value);
    },
  };
  let sharedInstance: Shared;
  class Shared {
    constructor() {
      sharedInstance = this;
    }
    session: SharedSession | null = options.shared
      ? ({ snapshot: { revision: 0, items: [] } } as unknown as SharedSession)
      : null;
    readonly = false;
    savedGroups = [];
    status = 'personal';
    error = '';
    pending = 0;
    remainingSlots = Infinity;
    changed: ((plan: PlannedBeer[] | null) => void) | null = null;
    setListener(listener: Shared['changed']) {
      this.changed = listener;
    }
    setActive() {}
    markOffline() {}
    async hydrate() {
      await options.sharedHydration;
      if (options.sharedPlan) this.changed?.(options.sharedPlan);
    }
    async clearAfterPersonDeletion() {
      this.session = null;
      this.changed?.(null);
    }
    async leave() {
      this.session = null;
      this.changed?.(null);
    }
    async flushForRestart() {}
    async deleteAllMemberships(afterErase?: () => Promise<void>) {
      this.session = null;
      this.changed?.(null);
      await afterErase?.();
    }
    async restoreIdentitySession(session: SharedSession | null) {
      this.session = session;
      this.changed?.(session ? (options.sharedPlan ?? []) : null);
    }
    async importGroupAccess() {}
    async join() {
      this.session = { snapshot: { revision: 1, items: [] } } as unknown as SharedSession;
      await storage.writeState('convexSession', this.session);
      this.changed?.([]);
    }
    add(item: PlannedBeer) {
      this.changed?.([item]);
      return true;
    }
  }
  const usage = { record() {} };
  const visibility = {
    showRestrictedVenues: false,
    setShowRestrictedVenues: (value: boolean) => {
      visibility.showRestrictedVenues = value;
    },
    flushVenueVisibility: async () => {},
  };
  const client = {
    getQueryData: () => queryData,
    setQueryData: (_key: unknown, value: Catalogue) => {
      options.onCache?.(value);
      queryData = value;
      schedule();
    },
  };
  const mocks: Record<string, unknown> = {
    react,
    zustand: {
      useStore: (store: ReturnType<typeof createAppStore>, select: (state: unknown) => unknown) => {
        react.useEffect(() => store.subscribe(schedule), [store]);
        return select(store.getState());
      },
    },
    './app-state': { createAppStore, sharedState },
    'zustand/react/shallow': { useShallow: (select: unknown) => select },
    './backend-url': { BACKEND_URL: 'https://gaute.beer' },
    './web-preference': {
      webPreference: (_key: string, _parse: unknown, fallback: unknown) => fallback,
    },
    './unique-id': { uniqueId: () => 'test-unique-id' },
    'react/jsx-runtime': {
      jsx: (type: unknown, props: any) => {
        if (typeof type === 'symbol') {
          contexts.set(type, props.value);
          if (props.value?.getState) appStore = props.value;
        }
        return null;
      },
    },
    'react-native': {
      Platform: { OS: 'android' },
      AppState: { currentState: 'background', addEventListener: () => ({ remove() {} }) },
    },
    'expo-constants': {
      __esModule: true,
      default: { expoConfig: { extra: { apiUrl: 'https://gaute.beer' } } },
    },
    'expo-haptics': { selectionAsync: async () => {} },
    '@tanstack/react-query': options.queryClient
      ? {
          useQueryClient: () => options.queryClient,
          // One observer per hook call, as @tanstack/react-query's useQuery keeps.
          useQuery: (config: any) => {
            const slot = index++;
            const defaulted = options.queryClient!.defaultQueryOptions(config);
            if (!hooks[slot]) {
              const observer = new QueryObserver(options.queryClient!, defaulted);
              hooks[slot] = { observer, cleanup: observer.subscribe(schedule) };
            } else hooks[slot].observer.setOptions(defaulted);
            observedQuery = config;
            return hooks[slot].observer.getOptimisticResult(defaulted);
          },
        }
      : {
          useQueryClient: () => client,
          useQuery: (config: ReturnType<typeof catalogueOptions>) => {
            observedQuery = config;
            const result = {
              data: queryData,
              isError: false,
              dataUpdatedAt: 0,
              refetch: async () => {
                if (options.refreshed || options.refreshError)
                  return { isSuccess: !options.refreshError, data: options.refreshed };
                try {
                  const result = await (
                    config.queryFn as (context: { signal: AbortSignal }) => Promise<Catalogue>
                  )({ signal: new AbortController().signal, client } as any);
                  queryData = result;
                  schedule();
                  return { isSuccess: true, data: result };
                } catch {
                  return { isSuccess: false, data: queryData };
                }
              },
            };
            if (
              options.autoFetch &&
              !fetching &&
              (config as { enabled?: boolean }).enabled !== false
            ) {
              fetching = true;
              void result.refetch();
            }
            return result;
          },
        },
    './use-favorite-places': {
      useFavoritePlaces: () =>
        options.favoriteStore
          ? {
              ...options.favoriteStore.getSnapshot(),
              ...options.favoriteStore,
            }
          : {
              places: NO_PLACES,
              ready: true,
              error: '',
              flush: async () => {},
              replace: async () => {
                await options.replaceFavorites?.();
              },
              toggle: async () => {},
            },
    },
    './identity-local-state': identityLocalState,
    './private-local-edits': options.runtime?.edits ?? privateLocalEdits,
    './identity-storage-lock': {
      identityStorageLock: options.runtime?.lock ?? identityStorageLock,
    },
    './venue-id': { canonicalVenueId },
    './private-local-coordination': options.runtime?.coordination ?? privateLocalCoordination,
    './profile': {
      useProfile: () => ({
        profile: { displayName: '' },
        saveName: async (
          displayName: string,
          pendingSocialName?: AccountNameProfile['pendingSocialName'],
        ) =>
          storage.writeState('profile', {
            version: 1,
            displayName,
            ...(pendingSocialName ? { pendingSocialName } : {}),
          }),
        clearProfile: async () => storage.writeState('profile', null),
      }),
    },
    './appearance': { useAppTheme: () => ({ flushPreference: async () => {} }) },
    './language': { useTranslation: () => ({ flushPreference: async () => {} }) },
    './local-usage': { useLocalUsage: () => usage },
    './catalogue-query': {
      CityCatalogues: class extends CityCatalogues {
        constructor(deps: CityCatalogueDeps) {
          // Idle/timer scheduling has separate coverage. Store assertions wait
          // for promise work, without depending on when Node runs its timers.
          const fast = { ...deps, idle: async () => {}, defer: async () => {} };
          super(options.loaderDeps ? options.loaderDeps(fast) : fast);
        }
      },
      catalogueOptions,
      catalogueRequest,
      publishCatalogue,
      refreshCatalogue,
    },
    './restore-state': { restoreState },
    './storage': storage,
    './credential-storage': { GROUP_ACCESS_RECOVERY: 'group-access-recovery' },
    './client-catalogue': { clientCatalogue, clientCatalogueInBackground, emptyCatalogue },
    './copy': { PRICE_REFRESH_FAILED: 'Price refresh failed' },
    './cities': cities,
    './use-cities-revision': { useCitiesRevision: () => cities.getCitiesRevision() },
    './tonight': tonight,
    './public-prices': publicPrices,
    './shared-queue': { SharedQueueSync: Shared },
    './route-privacy': { assertShareableRoute() {} },
    './use-venue-visibility': { useVenueVisibility: () => visibility },
    './venue-access': venueAccess,
  };
  function actual(file: string, overrides: Record<string, unknown> = {}) {
    const loaded = { exports: {} as any };
    const code = transformSync(readFileSync(file, 'utf8'), {
      loader: 'tsx',
      jsx: 'automatic',
      format: 'cjs',
    }).code;
    const hostRequire = createRequire(process.cwd() + '/' + file);
    const require = (name: string) => overrides[name] ?? mocks[name] ?? hostRequire(name);
    if (options.runtime) options.runtime.evaluate(code, require, loaded);
    else new Function('require', 'module', 'exports', code)(require, loaded, loaded.exports);
    return loaded.exports;
  }
  let appearance: any, language: any, restoration: any;
  if (options.actualSettings) {
    appearance = actual('src/lib/appearance.tsx', {
      uniwind: { Uniwind: { setTheme() {} }, useUniwind: () => ({ theme: 'light' }) },
      'expo-system-ui': { setBackgroundColorAsync: async () => {} },
    });
    language = actual('src/lib/language.tsx', { 'expo-localization': { useLocales: () => [] } });
    mocks['./appearance'] = appearance;
    mocks['./language'] = language;
    mocks['./use-venue-visibility'] = actual('src/lib/use-venue-visibility.ts');
  }
  const module = { exports: {} as { StoreProvider: (props: object) => unknown } };
  const require = (name: string) => {
    assert.ok(name in mocks, `Unexpected Store import: ${name}`);
    return mocks[name];
  };
  // The Store hands its selected city to the actual catalogue Provider.
  const catalogueModule = { exports: {} as any };
  new Function('require', 'module', 'exports', catalogueCode)(
    require,
    catalogueModule,
    catalogueModule.exports,
  );
  mocks['./catalogue-provider'] = catalogueModule.exports;
  if (options.runtime) options.runtime.evaluate(code, require, module);
  else new Function('require', 'module', 'exports', code)(require, module, module.exports);
  if (options.identityRuntime) {
    mocks['./store'] = module.exports;
    mocks['./social-context'] = {
      useSocial: () => ({
        identityRuntime: () => options.identityRuntime,
        finishIdentityTransition: options.finishIdentityTransition,
      }),
    };
    mocks['./reconcile-merged-local-state'] = {
      reconcileMergedLocalState: async () => {
        assert.equal((await options.identityRuntime.mergedIdentityOrigins()).origins.length, 0);
      },
    };
    restoration = actual('src/lib/use-identity-restoration.ts');
  }
  let restore: any;
  const unsubscribe = options.favoriteStore?.subscribe(schedule);
  function render() {
    index = 0;
    effects = [];
    language?.LanguageProvider({ children: null });
    appearance?.AppearanceProvider({ children: null });
    catalogueModule.exports.CatalogueProvider({ children: null });
    module.exports.StoreProvider({ children: null });
    catalogueStatus = catalogueModule.exports.useCatalogueStatus();
    if (restoration) restore = restoration.useIdentityRestoration();
    for (const effect of effects) effect();
    options.onRender?.();
  }
  render();
  return {
    get value() {
      const state = appStore.getState();
      const catalogue =
        (options.queryClient
          ? options.queryClient.getQueryData<Catalogue>(['catalogue'])
          : queryData) ?? emptyCatalogue;
      return {
        ...state,
        ...catalogueStatus,
        catalogue,
        message: state.message || catalogueStatus.message,
        cityVenues: catalogue.venues.filter((row) => cities.cityForVenue(row).id === state.city),
      };
    },
    query: () => observedQuery,
    get shared() {
      return sharedInstance;
    },
    get appearance() {
      return appearance?.useAppTheme();
    },
    get language() {
      return language?.useTranslation();
    },
    restore: (owner: string, name = '') => restore(owner, name),
    writes,
    render,
    close: () => {
      mounted = false;
      unsubscribe?.();
      for (const hook of hooks) hook?.cleanup?.();
    },
  };
}
