import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import * as cities from '../src/lib/cities';
import * as publicPrices from '../src/lib/public-prices';
import * as tonight from '../src/lib/tonight';
import * as venueAccess from '../src/lib/venue-access';
import { createAppStore, sharedState } from '../src/lib/app-state';
import { restoreState } from '../src/lib/restore-state';
import {
  clientCatalogue,
  clientCatalogueInBackground,
  emptyCatalogue,
} from '../src/lib/client-catalogue';
import { CatalogueWriter, catalogueOptions, catalogueQueryKey } from '../src/lib/catalogue-query';
import type { Catalogue, Offer, PlannedBeer, Venue } from '../src/lib/domain';
import type { SharedSession } from '../src/lib/shared-protocol';

const catalogueCode = transformSync(readFileSync('src/lib/catalogue-provider.tsx', 'utf8'), {
  loader: 'tsx',
  jsx: 'automatic',
  format: 'cjs',
}).code;
const code = transformSync(readFileSync('src/lib/store.tsx', 'utf8'), {
  loader: 'tsx',
  jsx: 'automatic',
  format: 'cjs',
}).code;
const city: cities.City = {
  ...cities.BOOTSTRAP_CITIES.lund,
  id: 'restore-future-city',
  name: 'Future City',
  localName: 'Future City',
  center: { latitude: 60, longitude: 17 },
  bounds: [16.9, 59.9, 17.1, 60.1],
};
const venue: Venue = {
  city: city.id,
  id: city.id + '-pub',
  name: 'Saved pub',
  address: 'Main Street 1',
  ...city.center,
  offers: [],
};
const beer: PlannedBeer = {
  city: city.id,
  currency: 'SEK',
  id: 'saved-beer',
  kind: 'bar',
  venueId: venue.id,
  venue: venue.name,
  beer: '',
  price: 0,
  ml: 0,
  done: false,
  note: '',
  condition: '',
  addedAt: '2026-10-22',
};
const packet: Catalogue = {
  cities: [...Object.values(cities.BOOTSTRAP_CITIES), city],
  fetchedAt: '2026-10-22T08:00:00Z',
  source: 'Server data',
  venues: [venue],
};
const flush = async () => {
  for (let i = 0; i < 6; i++) await new Promise<void>((resolve) => setTimeout(resolve, 1));
};
// Execute the actual Provider with a small hook runner. This exercises async
// effect ordering and successive renders without installing a native renderer.
function mount(
  options: {
    state?: Record<string, unknown>;
    queryData?: Catalogue;
    sharedPlan?: PlannedBeer[];
    shared?: boolean;
    onCache?: (value: Catalogue) => void;
    refreshed?: Catalogue;
    refreshError?: boolean;
    failCatalogueWrites?: boolean;
    read?: (key: string) => Promise<unknown>;
    sharedHydration?: Promise<void>;
    autoFetch?: boolean;
  } = {},
) {
  const hooks: any[] = [];
  const writes: [string, unknown][] = [];
  let index = 0;
  let mounted = true;
  let scheduled = false;
  let queryData = options.queryData;
  let fetching = false;
  let observedQuery: ReturnType<typeof catalogueOptions>;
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
  const contexts = new Map<unknown, unknown>();
  let appStore: ReturnType<typeof createAppStore>;
  let catalogueStatus: any;
  const react = {
    createContext: (initial: unknown) => {
      const context = { Provider: Symbol('Provider') };
      contexts.set(context, initial);
      return context;
    },
    useContext: (context: unknown) => contexts.get(context),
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
      if (key === 'catalogue' && options.failCatalogueWrites) throw Error('Disk full');
      writes.push([key, value]);
      state[key] = value;
    },
  };
  class Shared {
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
    async hydrate() {
      await options.sharedHydration;
      if (options.sharedPlan) this.changed?.(options.sharedPlan);
    }
    add(item: PlannedBeer) {
      this.changed?.([item]);
      return true;
    }
  }
  const usage = { record() {} };
  const visibility = { showRestrictedVenues: false, flushVenueVisibility: async () => {} };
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
    'react/jsx-runtime': {
      jsx: (type: unknown, props: any) => {
        contexts.forEach((_value, context: any) => {
          if (context.Provider === type) contexts.set(context, props.value);
        });
        if (props.value?.getState) appStore = props.value;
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
    '@tanstack/react-query': {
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
        if (options.autoFetch && !fetching && (config as { enabled?: boolean }).enabled !== false) {
          fetching = true;
          void result.refetch();
        }
        return result;
      },
    },
    './profile': { useProfile: () => ({ profile: { displayName: '' } }) },
    './local-usage': { useLocalUsage: () => usage },
    './catalogue-query': {
      CatalogueWriter: class extends CatalogueWriter {
        constructor(write: (catalogue: Catalogue) => Promise<void>) {
          // Idle/timer scheduling has separate coverage. Store assertions wait
          // for promise work, without depending on when Node runs its timers.
          super(write, async () => {});
        }
      },
      catalogueOptions,
      catalogueQueryKey,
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
  function loadModule(source: string) {
    const module = { exports: {} as any };
    new Function('require', 'module', 'exports', source)(
      (name: string) => {
        assert.ok(name in mocks, `Unexpected Provider import: ${name}`);
        return mocks[name];
      },
      module,
      module.exports,
    );
    return module.exports;
  }
  const session = loadModule(code);
  const catalogueModule = loadModule(catalogueCode);
  function render() {
    index = 0;
    effects = [];
    catalogueModule.CatalogueProvider({ children: null });
    session.StoreProvider({ children: null });
    catalogueStatus = catalogueModule.useCatalogueStatus();
    for (const effect of effects) effect();
  }
  render();
  return {
    get value() {
      const state = appStore.getState();
      const catalogue = queryData ?? emptyCatalogue;
      return {
        ...state,
        ...catalogueStatus,
        catalogue,
        message: state.message || catalogueStatus.message,
        cityVenues: catalogue.venues.filter((row) => cities.cityForVenue(row).id === state.city),
      };
    },
    writes,
    query: () => observedQuery,
    render,
    close: () => {
      mounted = false;
      for (const hook of hooks) hook?.cleanup?.();
    },
  };
}
function setup(t: { after: (fn: () => void) => void }) {
  const previous = cities.CITY_IDS.map((id) => cities.CITIES[id]);
  cities.installCatalogueCities({});
  t.after(() => cities.installCatalogueCities({ cities: previous }));
}

test('Provider cold boot installs future metadata before publishing cached venues and restores its selected city', async (t) => {
  setup(t);
  const seen: string[] = [];
  const app = mount({
    state: { catalogue: packet, city: city.id, plan: [beer] },
    onCache: (cache) => {
      assert.equal(cities.isCityId(city.id), true);
      assert.equal(cities.cityForVenue(cache.venues[0]).id, city.id);
      seen.push('cache');
    },
  });
  t.after(app.close);
  await flush();
  assert.deepEqual(seen, ['cache']);
  assert.equal(app.value.ready, true);
  assert.equal(app.value.city, city.id);
  assert.equal(app.value.cityVenues.length, 1);
  assert.equal(app.value.plan[0].city, city.id);
  assert.equal(app.value.plan[0].currency, 'SEK');
  assert.ok(app.writes.some(([key]) => key === 'plan'));
});

test('prices prefetch while catalogue storage, city and group restoration are still pending', async (t) => {
  setup(t);
  const pending = new Promise<never>(() => {});
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    requests++;
    return Response.json(packet);
  });
  const app = mount({
    autoFetch: true,
    sharedHydration: pending,
    read: async (key) => (key === 'plan' ? null : pending),
  });
  t.after(app.close);
  assert.notEqual((app.query() as { enabled?: boolean }).enabled, false);
  for (let i = 0; i < 30 && !app.value.catalogue.fetchedAt; i++) await flush();
  assert.equal(requests, 1);
  assert.equal(app.value.catalogue.venues[0].id, venue.id);
  assert.equal(app.value.ready, false, 'Only personal/group editing still depends on saved state');
  assert.throws(() => app.value.add(venue), /still loading/);
  assert.equal(
    app.writes.some(([key]) => key === 'plan'),
    false,
  );
});

test('a late offline catalogue cannot replace a completed network prefetch', async (t) => {
  setup(t);
  let release!: (value: unknown) => void;
  const offline = new Promise((resolve) => {
    release = resolve;
  });
  const fresh = { ...packet, source: 'Fresh network', venues: [] };
  t.mock.method(globalThis, 'fetch', async () => Response.json(fresh));
  const app = mount({
    autoFetch: true,
    read: async (key) => (key === 'catalogue' ? offline : null),
  });
  t.after(app.close);
  for (let i = 0; i < 30 && app.value.catalogue.source !== fresh.source; i++) await flush();
  release(packet);
  await flush();
  assert.equal(app.value.catalogue.source, fresh.source);
  assert.equal(
    app.value.catalogue.venues.length,
    0,
    'Removed venues cannot come back from an older cache',
  );
});

test('Provider restores future-city personal and shared items even when its catalogue cache is unreadable', async (t) => {
  setup(t);
  const undiscovered = {
    ...beer,
    city: 'not-restored-yet-city',
    venueId: 'not-restored-yet-city-pub',
  };
  assert.equal(
    cities.findCityForVenue({ id: undiscovered.venueId, city: undiscovered.city }),
    undefined,
  );
  for (const sharedPlan of [undefined, [undiscovered]]) {
    const app = mount({
      state: { city: undiscovered.city, plan: [{ ...undiscovered, id: 'personal' }] },
      sharedPlan,
      read: async (key) => {
        if (key === 'catalogue') throw Error('Unreadable catalogue');
        if (key === 'plan') return [{ ...undiscovered, id: 'personal' }];
        return null;
      },
    });
    await flush();
    assert.equal(app.value.ready, true);
    assert.equal(app.value.plan.length, 1);
    assert.equal(app.value.plan[0].id, sharedPlan ? beer.id : 'personal');
    assert.equal(app.value.plan[0].currency, 'SEK');
    assert.equal(app.value.catalogue.venues.length, 0);
    app.close();
  }
});

test('Provider keeps a chosen new city when an earlier saved preference finishes reading late', async (t) => {
  setup(t);
  let release!: (value: unknown) => void;
  const savedCity = new Promise((resolve) => {
    release = resolve;
  });
  const app = mount({
    read: async (key) => (key === 'catalogue' ? packet : key === 'city' ? savedCity : null),
  });
  t.after(app.close);
  await flush();
  app.value.setCity(city.id);
  release('oslo');
  await flush();
  assert.equal(app.value.city, city.id);
});

test('Provider falls back from a retired active city while preserving the saved personal plan', async (t) => {
  setup(t);
  const app = mount({ state: { catalogue: packet, city: city.id, plan: [beer] } });
  t.after(app.close);
  await flush();
  cities.installCatalogueCities({});
  app.render();
  assert.equal(app.value.city, 'oslo');
  assert.equal(app.value.plan[0].city, city.id);
  assert.equal(app.value.plan[0].currency, 'SEK');
});

test('adding a venue preserves an explicitly priced currency in personal and shared Tonight items', async (t) => {
  setup(t);
  for (const shared of [false, true]) {
    const app = mount({ state: { catalogue: packet }, shared });
    await flush();
    const offer: Offer = {
      id: 'special',
      beer: 'Pils',
      price: 49,
      ml: 400,
      currency: 'DKK',
      checkedAt: '2026-10-22',
      condition: 'Regular',
      sourceKind: 'imported',
    };
    app.value.add(venue, offer);
    await flush();
    assert.equal(app.value.plan[0].currency, 'DKK');
    assert.equal(app.value.plan[0].city, city.id);
    app.close();
  }
});

test('Provider refresh exposes successful fresh data and withholds stale data on failure', async (t) => {
  setup(t);
  for (const refreshError of [false, true]) {
    const app = mount({ state: {}, refreshed: packet, refreshError });
    assert.equal(
      await app.value.refresh(),
      refreshError ? undefined : packet,
      'Data refresh is independent of plan hydration',
    );
    await flush();
    assert.equal(await app.value.refresh(), refreshError ? undefined : packet);
    app.close();
  }
});

test('Provider protects malformed saved city context from replacement during hydration', async (t) => {
  setup(t);
  const app = mount({ state: { plan: [{ ...beer, city: { invalid: true } }] } });
  t.after(app.close);
  await flush();
  assert.equal(app.value.ready, true);
  assert.deepEqual(app.value.plan, []);
  assert.match(app.value.message, /Saved plan could not be read/);
  assert.equal(
    app.writes.some(([key]) => key === 'plan'),
    false,
  );
  await assert.rejects(app.value.prepareForRestart(), /Could not save your plan/);
});

test('Provider loads new city data in memory when disk saving fails and leaves the old offline cache intact', async (t) => {
  setup(t);
  const old: Catalogue = { fetchedAt: '2026-10-21', source: 'Previous offline cache', venues: [] };
  const state = { catalogue: old };
  const app = mount({ state, failCatalogueWrites: true });
  t.after(app.close);
  t.mock.method(globalThis, 'fetch', async () => Response.json(packet));
  await flush();
  const loaded = await app.value.refresh();
  await flush();
  assert.equal(loaded.venues[0].city, city.id);
  assert.equal(app.value.catalogue.venues[0].city, city.id);
  assert.equal(cities.isCityId(city.id), true);
  assert.equal(state.catalogue, old);
  assert.match(app.value.message, /could not be saved for offline use/);
});

test('Provider refresh keeps its usable catalogue, selected city and Tonight when new city metadata is invalid', async (t) => {
  setup(t);
  const app = mount({ state: { catalogue: packet, city: city.id, plan: [beer] } });
  t.after(app.close);
  await flush();
  const old = app.value.catalogue;
  const revision = cities.getCitiesRevision();
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ ...packet, venues: [{ ...venue, city: 'not-declared' }] }),
  );
  assert.equal(await app.value.refresh(), undefined);
  await flush();
  assert.equal(app.value.catalogue, old);
  assert.equal(app.value.city, city.id);
  assert.equal(app.value.plan[0].venueId, beer.venueId);
  assert.equal(cities.getCitiesRevision(), revision);
});
