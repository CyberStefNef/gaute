import * as venueIdentity from '../src/lib/venue-id';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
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
  catalogue?: Catalogue;
  refresh: () => Promise<Catalogue | undefined>;
}) {
  const slots: any[] = [];
  let index = 0;
  let active = true;
  let scheduled = false;
  let afterUnmount = 0;
  let renders = 0;
  let id = options.id;
  let ready = options.ready ?? true;
  let catalogue = options.catalogue ?? previous;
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
    react,
    './store': { useStore: () => ({ catalogue, ready, refresh: options.refresh }) },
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
    get afterUnmount() {
      return afterUnmount;
    },
    update(next: { id?: string; ready?: boolean; catalogue?: Catalogue }) {
      if ('id' in next) id = next.id;
      if ('ready' in next) ready = next.ready!;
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
