import * as venueIdentity from '../src/lib/venue-id';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { QueryClient, QueryObserver, onlineManager } from '@tanstack/react-query';
import { catalogueOptions, publishCatalogue, refreshCatalogue } from '../src/lib/catalogue-query';
import { catalogueServer, testCatalogueLoader } from './helpers/catalogue-server';
import * as cities from '../src/lib/cities';
import {
  BOOTSTRAP_CITIES,
  CITIES,
  CITY_IDS,
  cityForVenue,
  installCatalogueCities,
  type City,
} from '../src/lib/cities';
import type { Catalogue, Venue } from '../src/lib/domain';

const code = transformSync(readFileSync('src/lib/use-linked-venue.ts', 'utf8'), {
  loader: 'ts',
  format: 'cjs',
}).code;
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}
const flush = async () => {
  for (let i = 0; i < 4; i++) await new Promise<void>((resolve) => setImmediate(resolve));
};
const previous: Catalogue = { fetchedAt: '2026-10-21', source: 'Saved catalogue', venues: [] };
const city: City = {
  ...BOOTSTRAP_CITIES.lund,
  id: 'linked-future-city',
  name: 'Future City',
  localName: 'Future City',
  center: { latitude: 60, longitude: 17 },
  bounds: [16.9, 59.9, 17.1, 60.1],
};
function venue(id: string): Venue {
  return {
    id,
    city: city.id,
    name: 'Linked pub',
    address: 'Main Street',
    ...city.center,
    offers: [],
  };
}
function packet(...venues: Venue[]): Catalogue {
  return {
    cities: [...Object.values(BOOTSTRAP_CITIES), city],
    fetchedAt: '2026-10-22',
    source: 'Current server',
    venues,
  };
}
function mount(options: {
  id?: string;
  ready?: boolean;
  cataloguePaused?: boolean;
  catalogue?: Catalogue;
  refresh: (city?: string) => Promise<Catalogue | undefined>;
}) {
  const slots: any[] = [];
  let index = 0;
  let active = true;
  let scheduled = false;
  let afterUnmount = 0;
  let renders = 0;
  let id = options.id;
  let ready = options.ready ?? true;
  let cataloguePaused = options.cataloguePaused ?? false;
  let catalogue = options.catalogue ?? previous;
  const ensured: (string | undefined)[] = [];
  let value: any;
  let effects: (() => void)[] = [];
  const equal = (a: unknown[], b: unknown[]) =>
    a?.length === b?.length && a.every((item, i) => Object.is(item, b[i]));
  const schedule = () => {
    if (scheduled || !active) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      if (active) render();
    });
  };
  const react = {
    useRef: (current: unknown) => {
      const slot = index++;
      return slots[slot] ?? (slots[slot] = { current });
    },
    useState: (initial: unknown) => {
      const slot = index++;
      if (!(slot in slots)) slots[slot] = { value: initial };
      return [
        slots[slot].value,
        (next: unknown) => {
          if (!active) {
            afterUnmount++;
            return;
          }
          if (!Object.is(next, slots[slot].value)) {
            slots[slot].value = next;
            schedule();
          }
        },
      ];
    },
    useCallback: (fn: unknown, deps: unknown[]) => {
      const slot = index++;
      if (!slots[slot] || !equal(slots[slot].deps, deps)) slots[slot] = { value: fn, deps };
      return slots[slot].value;
    },
    useEffect: (run: () => (() => void) | undefined, deps: unknown[]) => {
      const slot = index++;
      if (slots[slot] && equal(slots[slot].deps, deps)) return;
      effects.push(() => {
        slots[slot]?.cleanup?.();
        slots[slot] = { deps, cleanup: run() };
      });
    },
  };
  const module = { exports: {} as { useLinkedVenue: (id: string | undefined) => any } };
  const mocks: Record<string, unknown> = {
    './venue-id': venueIdentity,
    'zustand/react/shallow': { useShallow: (select: unknown) => select },
    react,
    '@/lib/catalogue-provider': {
      useCatalogueData: () => catalogue,
      useCatalogueStatus: () => ({ cataloguePaused, refresh: options.refresh }),
      useCatalogueVenueCity: (venueId: string | undefined) => ensured.push(venueId),
    },
    './store': {
      useStore: () => ({ catalogue, ready, cataloguePaused, refresh: options.refresh }),
    },
    './cities': cities,
  };
  new Function('require', 'module', 'exports', code)(
    (name: string) => {
      assert.ok(name in mocks, name);
      return mocks[name];
    },
    module,
    module.exports,
  );
  function render() {
    renders++;
    index = 0;
    effects = [];
    value = module.exports.useLinkedVenue(id);
    for (const effect of effects) effect();
  }
  render();
  return {
    get value() {
      return value;
    },
    get renders() {
      return renders;
    },
    /** Venue ids whose city the hook asked the loader to load first. */
    get ensured() {
      return ensured;
    },
    get afterUnmount() {
      return afterUnmount;
    },
    update(next: {
      id?: string;
      ready?: boolean;
      catalogue?: Catalogue;
      cataloguePaused?: boolean;
    }) {
      if ('id' in next) id = next.id;
      if ('ready' in next) ready = next.ready!;
      if ('cataloguePaused' in next) cataloguePaused = next.cataloguePaused!;
      if (next.catalogue) catalogue = next.catalogue;
      render();
    },
    close() {
      active = false;
      for (const slot of slots) slot?.cleanup?.();
    },
  };
}

test('a linked venue absent from old cache requests fresh data once and stays pending until it arrives', async (t) => {
  const pending = deferred<Catalogue | undefined>();
  let requests = 0;
  const app = mount({
    id: 'new-pub',
    refresh: () => {
      requests++;
      return pending.promise;
    },
  });
  t.after(app.close);
  await flush();
  assert.equal(requests, 1);
  assert.equal(app.value.status, 'loading');
  assert.equal(app.value.venue, undefined);
  app.update({ catalogue: { ...previous } });
  await flush();
  assert.equal(
    requests,
    1,
    'Unrelated cache renders do not repeat the request or consume the link',
  );
  const found = venue('new-pub');
  pending.resolve(packet(found));
  await flush();
  assert.equal(app.value.status, 'found');
  assert.equal(app.value.venue, found);
});

test('an existing cached link opens without fetching and readiness gates missing links', async (t) => {
  const found = venue('cached');
  let requests = 0;
  const app = mount({
    id: 'cached',
    ready: false,
    catalogue: packet(found),
    refresh: async () => {
      requests++;
      return packet();
    },
  });
  t.after(app.close);
  await flush();
  assert.equal(app.value.venue, found);
  assert.equal(requests, 0);
  app.update({ id: 'not-yet-loaded' });
  await flush();
  assert.equal(app.value.status, 'loading');
  assert.equal(requests, 0);
  app.update({ ready: true });
  await flush();
  assert.equal(requests, 1);
  assert.equal(app.value.status, 'missing');
});

test('an uncached offline link shows connection recovery and starts loading when Query resumes', async (t) => {
  const pending = deferred<Catalogue | undefined>();
  let requests = 0;
  const app = mount({
    id: 'offline-pub',
    cataloguePaused: true,
    refresh: () => {
      requests++;
      return pending.promise;
    },
  });
  t.after(app.close);
  await flush();
  assert.equal(app.value.status, 'failed', 'An offline link must not spin until reconnection');
  assert.equal(requests, 0);
  await app.value.retry();
  assert.equal(requests, 0, 'Retry must not join a promise paused until the network returns');
  app.update({ cataloguePaused: false });
  await flush();
  assert.equal(app.value.status, 'loading');
  assert.equal(requests, 1);
  const found = venue('offline-pub');
  pending.resolve(packet(found));
  await flush();
  assert.equal(app.value.status, 'found');
  assert.equal(app.value.venue, found);
});

test('a linked fetch paused during retry remains recoverable without cancelling its shared request', async (t) => {
  const pending = deferred<Catalogue | undefined>();
  let requests = 0;
  const app = mount({
    id: 'paused-pub',
    refresh: () => {
      requests++;
      return pending.promise;
    },
  });
  t.after(app.close);
  await flush();
  assert.equal(app.value.status, 'loading');
  app.update({ cataloguePaused: true });
  await flush();
  assert.equal(app.value.status, 'failed');
  await app.value.retry();
  assert.equal(requests, 1, 'A paused request remains shared with the catalogue query');
  app.update({ cataloguePaused: false });
  await flush();
  assert.equal(app.value.status, 'loading');
  assert.equal(requests, 1, 'Reconnection resumes the existing refresh');
  const found = venue('paused-pub');
  pending.resolve(packet(found));
  await flush();
  assert.equal(app.value.venue, found);
  assert.equal(app.value.status, 'found');
});

test(
  'an actual Query retry paused offline offers recovery and finishes its original request on reconnect',
  { timeout: 5000 },
  async (t) => {
    const wasOnline = onlineManager.isOnline();
    const oldCities = CITY_IDS.map((id) => CITIES[id]);
    const client = new QueryClient();
    client.mount();
    onlineManager.setOnline(true);
    const found = venue('network-recovery');
    let requests = 0;
    t.mock.method(
      globalThis,
      'fetch',
      catalogueServer(
        () => packet(found),
        (cities) => {
          if (cities !== 'oslo') return;
          if (++requests === 1) {
            onlineManager.setOnline(false);
            throw Error('Network lost');
          }
        },
      ),
    );
    const loader = testCatalogueLoader();
    publishCatalogue(client, loader);
    const observer = new QueryObserver(client, {
      ...catalogueOptions(loader),
      enabled: false,
      retryDelay: 0,
    });
    const paused = deferred<void>();
    const completed = deferred<void>();
    let app: ReturnType<typeof mount> | undefined;
    const unsubscribe = observer.subscribe((query) => {
      app?.update({
        catalogue: query.data ?? previous,
        cataloguePaused: query.fetchStatus === 'paused',
      });
      if (query.fetchStatus === 'paused') paused.resolve();
      if (query.isSuccess && query.fetchStatus === 'idle') completed.resolve();
    });
    t.after(() => {
      app?.close();
      unsubscribe();
      client.unmount();
      client.clear();
      onlineManager.setOnline(wasOnline);
      installCatalogueCities({ cities: oldCities });
    });
    app = mount({
      id: found.id,
      // As useCatalogueStatus: the selected city, then every other city.
      refresh: (city) =>
        refreshCatalogue(loader, () => observer.refetch({ cancelRefetch: false }), city),
    });
    await paused.promise;
    assert.equal(observer.getCurrentResult().fetchStatus, 'paused');
    assert.equal(app.value.status, 'failed');
    assert.equal(requests, 1);
    await app.value.retry();
    assert.equal(requests, 1);
    onlineManager.setOnline(true);
    await completed.promise;
    await loader.settled();
    await flush();
    assert.equal(requests, 2);
    assert.ok(app.ensured.includes(found.id), 'the linked venue city loads first');
    assert.equal(app.value.status, 'found');
    assert.equal(app.value.venue.id, found.id);
  },
);

test('cached venue links open immediately while the catalogue refresh is paused offline', async (t) => {
  const found = venue('offline-cached');
  let requests = 0;
  const app = mount({
    id: found.id,
    catalogue: packet(found),
    cataloguePaused: true,
    refresh: async () => {
      requests++;
      return undefined;
    },
  });
  t.after(app.close);
  await flush();
  assert.equal(app.value.status, 'found');
  assert.equal(app.value.venue, found);
  assert.equal(requests, 0);
});

test('failed linked-venue refresh preserves retry intent and a later retry recovers', async (t) => {
  let requests = 0;
  const recovered = venue('retry-pub');
  const app = mount({
    id: recovered.id,
    refresh: async () => {
      requests++;
      return requests === 1 ? undefined : packet(recovered);
    },
  });
  t.after(app.close);
  await flush();
  assert.equal(app.value.status, 'failed');
  assert.equal(app.value.venue, undefined);
  app.update({ catalogue: { ...previous } });
  await flush();
  assert.equal(requests, 1, 'Failure does not start an automatic request loop');
  await app.value.retry();
  await flush();
  assert.equal(requests, 2);
  assert.equal(app.value.status, 'found');
  assert.equal(app.value.venue, recovered);
});

test('a thrown linked refresh stays retryable and successful absence is distinct from a network failure', async (t) => {
  let requests = 0;
  const app = mount({
    id: 'missing',
    refresh: async () => {
      if (++requests === 1) throw Error('Offline');
      return packet();
    },
  });
  t.after(app.close);
  await flush();
  assert.equal(app.value.status, 'failed');
  await app.value.retry();
  await flush();
  assert.equal(app.value.status, 'missing');
  assert.equal(requests, 2);
});

test('a late response for an earlier venue ID cannot replace the current link', async (t) => {
  const pending = [deferred<Catalogue | undefined>(), deferred<Catalogue | undefined>()];
  let requests = 0;
  const app = mount({ id: 'first', refresh: () => pending[requests++].promise });
  t.after(app.close);
  await flush();
  app.update({ id: 'second' });
  await flush();
  const second = venue('second');
  pending[1].resolve(packet(second));
  await flush();
  assert.equal(app.value.venue, second);
  pending[0].resolve(packet(venue('first')));
  await flush();
  assert.equal(app.value.venue, second);
  assert.equal(app.value.status, 'found');
});

test('the fetched venue survives cache-publication delay and loses its fallback when newer cache removes it', async (t) => {
  const oldCities = CITY_IDS.map((id) => CITIES[id]);
  t.after(() => installCatalogueCities({ cities: oldCities }));
  installCatalogueCities({});
  const pending = deferred<Catalogue | undefined>();
  const found = venue('published-later');
  const latest = packet(found);
  let response: Promise<Catalogue | undefined> = pending.promise;
  const app = mount({ id: found.id, refresh: () => response });
  t.after(app.close);
  await flush();
  // The real Store query installs metadata before resolving refresh, while the
  // observer's new catalogue render may happen slightly later.
  installCatalogueCities(latest);
  pending.resolve(latest);
  await flush();
  assert.equal(app.value.venue, found);
  assert.equal(cityForVenue(app.value.venue).id, city.id);
  app.update({ catalogue: latest });
  await flush();
  assert.equal(app.value.venue, found);
  const removed = { ...latest, venues: [] };
  response = Promise.resolve(removed);
  app.update({ catalogue: removed });
  assert.equal(
    app.value.venue,
    undefined,
    'An old fetched fallback cannot resurrect a newer server removal',
  );
  await flush();
  assert.equal(app.value.venue, undefined);
  assert.equal(app.value.status, 'missing');
});

test('finishing a linked fetch after unmount does not update state', async () => {
  const pending = deferred<Catalogue | undefined>();
  const app = mount({ id: 'late', refresh: () => pending.promise });
  await flush();
  app.close();
  const renders = app.renders;
  pending.resolve(packet(venue('late')));
  await flush();
  assert.equal(app.afterUnmount, 0);
  assert.equal(app.renders, renders);
});

test('returning to the same linked ID ignores an earlier attempt that finishes after the latest one', async (t) => {
  const pending = [
    deferred<Catalogue | undefined>(),
    deferred<Catalogue | undefined>(),
    deferred<Catalogue | undefined>(),
  ];
  let requests = 0;
  const app = mount({ id: 'again', refresh: () => pending[requests++].promise });
  t.after(app.close);
  await flush();
  app.update({ id: 'other' });
  await flush();
  app.update({ id: 'again' });
  await flush();
  const found = venue('again');
  pending[2].resolve(packet(found));
  await flush();
  assert.equal(app.value.venue, found);
  pending[0].resolve(packet());
  pending[1].resolve(undefined);
  await flush();
  assert.equal(app.value.venue, found);
  assert.equal(app.value.status, 'found');
});
