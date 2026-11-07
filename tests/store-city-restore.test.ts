import { mountStore as mount } from './helpers/store-provider';
import { catalogueServer } from './helpers/catalogue-server';
import { cityCatalogueKey } from '../src/lib/catalogue-query';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as cities from '../src/lib/cities';
import type { Catalogue, Offer, PlannedBeer, Venue } from '../src/lib/domain';
import { privateLocalRecovery } from '../src/lib/private-local-edits';
import type { PrivateSyncState } from '../src/lib/private-sync-state';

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
/** Wait for asynchronous loading, bounded so a regression fails instead of hanging. */
async function until(check: () => boolean, timeoutMs = 2000) {
  const started = Date.now();
  while (!check()) {
    assert.ok(Date.now() - started < timeoutMs, 'condition not reached');
    await new Promise<void>((resolve) => setTimeout(resolve, 2));
  }
}

function setup(t: { after: (fn: () => void) => void }) {
  const previous = cities.CITY_IDS.map((id) => cities.CITIES[id]);
  cities.installCatalogueCities({});
  t.after(() => cities.installCatalogueCities({ cities: previous }));
}

test('group snapshot callbacks and leaving a group never project its displayed plan into private recovery', async (t) => {
  setup(t);
  const group = { ...beer, id: 'group-item', note: 'A group-only note' };
  const state = { plan: [group], personalPlan: [] as PlannedBeer[] };
  const app = mount({ state, shared: true, sharedPlan: [group] });
  await flush();
  let journal: PrivateSyncState | null = null;
  const recovery = privateLocalRecovery('store-group-recovery', {
    read: async () => journal,
    write: async (data) => {
      journal = structuredClone(data);
    },
    complete: async () => {
      journal = null;
    },
  });
  t.after(async () => {
    await recovery.release();
    app.close();
  });
  const original: PrivateSyncState = {
    version: 1,
    plan: [beer],
    favorites: [],
    settings: {
      appearance: 'system',
      language: 'system',
      city: 'oslo',
      showRestrictedVenues: false,
    },
    audience: 'private',
  };
  await assert.rejects(
    recovery.apply(
      original,
      async () => {
        throw Error('Cloud apply failed');
      },
      async () => {
        throw Error('Rollback disk failure');
      },
    ),
    /Rollback disk failure/,
  );
  app.shared.changed?.([{ ...group, done: true }]);
  await flush();
  assert.equal(app.value.plan[0].id, 'group-item');
  assert.equal(app.value.plan[0].done, true);
  await app.value.leaveShared();
  await flush();
  assert.deepEqual(app.value.plan, [], 'Leaving the group displays the current disk plan');
  app.value.setCity('lund');
  await flush();
  assert.deepEqual((journal as PrivateSyncState | null)?.plan, [beer]);
  assert.equal((journal as PrivateSyncState | null)?.settings.city, 'lund');
  await recovery.recover(async (data) => app.value.replacePrivatePlan(data.plan));
  await flush();
  assert.equal(app.value.plan[0].id, beer.id);
  assert.deepEqual(state.personalPlan, [beer]);
  assert.equal(journal, null);
});

test('local deletion removes both the current group plan and saved private plan before restart', async (t) => {
  setup(t);
  const state = { plan: [beer], personalPlan: [beer] };
  const app = mount({ state, shared: true });
  await flush();
  await app.value.clearDeletedSocialData();
  await flush();
  assert.deepEqual(state.plan, []);
  assert.deepEqual(state.personalPlan, []);
  app.close();
  const restarted = mount({ state });
  await flush();
  assert.deepEqual(restarted.value.plan, []);
  restarted.close();
});

test('local deletion reports a failure rather than accepting a retained private plan', async (t) => {
  setup(t);
  const state = { plan: [beer], personalPlan: [beer] };
  const app = mount({ state, shared: true, failPersonalPlanWrites: true });
  await flush();
  await assert.rejects(app.value.clearDeletedSocialData(), /Disk full/);
  assert.deepEqual(state.personalPlan, [beer]);
  app.close();
});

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
});

test('prices prefetch while catalogue storage, city and group restoration are still pending', async (t) => {
  setup(t);
  const pending = new Promise<never>(() => {});
  const requests: string[] = [];
  t.mock.method(
    globalThis,
    'fetch',
    catalogueServer(
      () => packet,
      (cities) => void requests.push(cities),
    ),
  );
  const app = mount({
    autoFetch: true,
    sharedHydration: pending,
    // Even the saved city and saved prices never answer.
    read: async (key) => (key === 'plan' ? null : pending),
  });
  t.after(app.close);
  assert.notEqual((app.query() as { enabled?: boolean }).enabled, false);
  await until(() => app.value.catalogue.venues.some((row: Venue) => row.id === venue.id));
  assert.equal(requests[0], 'oslo');
  assert.equal(new Set(requests).size, requests.length, 'one request per city');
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
  t.mock.method(
    globalThis,
    'fetch',
    catalogueServer(() => fresh),
  );
  const app = mount({
    autoFetch: true,
    read: async (key) => (key === 'catalogue' ? offline : null),
  });
  t.after(app.close);
  // Every city has answered from the network before the old copy is read.
  await until(() => app.value.catalogue.source === fresh.source && !app.value.partial);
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
  // Saved prices (and their cities) restore even while the saved city is still unread.
  await until(() => cities.isCityId(city.id));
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
    t.mock.method(
      globalThis,
      'fetch',
      catalogueServer(
        () => packet,
        () => (refreshError ? Response.json({}, { status: 503 }) : undefined),
      ),
    );
    const app = mount({ state: {} });
    const fresh = await app.value.refresh();
    if (refreshError) assert.equal(fresh, undefined, 'stale data is not returned as fresh');
    else
      assert.deepEqual(
        fresh?.venues.map((row: Venue) => row.id),
        [venue.id],
        'Data refresh is independent of plan hydration',
      );
    await flush();
    assert.equal((await app.value.refresh())?.venues.length, refreshError ? undefined : 1);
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
  t.mock.method(
    globalThis,
    'fetch',
    catalogueServer(() => packet),
  );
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

test('explicit deletion clears an unreadable personal plan before an immediate restart', async () => {
  const state: Record<string, unknown> = {
    plan: { note: 'Private unreadable note' },
    personalPlan: [beer],
  };
  const app = mount({ state });
  await flush();
  assert.match(app.value.message, /could not be read/);
  await app.value.deleteAllGroupData();
  app.close();
  assert.deepEqual(state.plan, []);
  assert.deepEqual(state.personalPlan, []);
  const restarted = mount({ state });
  await flush();
  assert.deepEqual(restarted.value.plan, []);
  restarted.close();
});

test('deletion drains an older in-flight plan write before confirming the empty saved plan', async () => {
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  let first = true;
  const state: Record<string, unknown> = { plan: [{ ...beer, note: 'Private saved note' }] };
  const app = mount({
    state,
    write: async (key) => {
      if (key === 'plan' && first) {
        first = false;
        await blocked;
      }
    },
  });
  await flush();
  let finished = false;
  const deletion = app.value.deleteAllGroupData().then(() => {
    finished = true;
  });
  await flush();
  assert.equal(finished, false);
  assert.notDeepEqual(state.plan, []);
  release();
  await deletion;
  app.close();
  assert.deepEqual(state.plan, []);
});

test('a failed explicit plan clear rejects deletion and can be retried without restoring old edits', async () => {
  let failing = true;
  const original = { note: 'Private unreadable note' };
  const state: Record<string, unknown> = { plan: original };
  const app = mount({
    state,
    write: async (key) => {
      if (key === 'plan' && failing) throw Error('Disk unavailable');
    },
  });
  await flush();
  await assert.rejects(app.value.deleteAllGroupData(), /Disk unavailable/);
  assert.equal(state.plan, original);
  failing = false;
  await app.value.deleteAllGroupData();
  app.close();
  assert.deepEqual(state.plan, []);
});

test('city persistence failure preserves the previous selection and explicit retry restores it on cold boot', async (t) => {
  setup(t);
  const state: Record<string, unknown> = { city: 'oslo' };
  let failing = false;
  const write = async (key: string) => {
    if (failing && key === 'city') throw Error('Disk full');
  };
  const app = mount({ state, write });
  t.after(app.close);
  await flush();
  failing = true;
  app.value.setCity('gothenburg');
  await flush();
  assert.equal(app.value.city, 'gothenburg');
  assert.equal(state.city, 'oslo');
  failing = false;
  app.value.setCity('gothenburg');
  await flush();
  assert.equal(state.city, 'gothenburg');
  app.close();
  const restarted = mount({ state });
  t.after(restarted.close);
  await flush();
  assert.equal(restarted.value.city, 'gothenburg');
});

test('personal plan persistence failure preserves disk and explicit restart preparation retries the current edits', async (t) => {
  setup(t);
  const state: Record<string, unknown> = { catalogue: packet, plan: [beer] };
  let failing = false;
  const app = mount({
    state,
    write: async (key) => {
      if (failing && key === 'plan') throw Error('Disk full');
    },
  });
  t.after(app.close);
  await flush();
  failing = true;
  app.value.toggle(beer.id);
  await flush();
  assert.equal(app.value.plan[0].done, true);
  assert.equal((state.plan as PlannedBeer[])[0].done, false);
  assert.match(app.value.message, /Could not save Tonight/);
  await assert.rejects(app.value.prepareForRestart(), /Disk full/);
  failing = false;
  await app.value.prepareForRestart();
  assert.equal((state.plan as PlannedBeer[])[0].done, true);
  app.close();
  const restarted = mount({ state });
  t.after(restarted.close);
  await flush();
  assert.equal(restarted.value.plan[0].done, true);
});

test('catalogue refresh persists validated city packets that a cold offline boot restores', async (t) => {
  setup(t);
  const state: Record<string, unknown> = {};
  const app = mount({ state });
  t.after(app.close);
  t.mock.method(
    globalThis,
    'fetch',
    catalogueServer(() => packet),
  );
  await flush();
  await app.value.refresh();
  await until(() => !!state[cityCatalogueKey(city.id)]);
  const saved = state[cityCatalogueKey(city.id)] as Catalogue & { etag?: string };
  assert.deepEqual(saved.venues, [venue]);
  assert.deepEqual(saved.cities, packet.cities);
  assert.deepEqual((state[cityCatalogueKey('oslo')] as Catalogue).venues, []);
  app.close();
  t.mock.method(globalThis, 'fetch', async () => {
    throw Error('Offline');
  });
  const restarted = mount({ state, autoFetch: true });
  t.after(restarted.close);
  await until(() => restarted.value.catalogue.venues.length === 1);
  assert.deepEqual(restarted.value.catalogue.venues, [venue]);
  assert.equal(restarted.value.cityVenues.length, 0);
  restarted.value.setCity(city.id);
  await flush();
  assert.equal(restarted.value.cityVenues[0].id, venue.id);
});

test('personal plan removal wins over an older queued save and stays removed after restart', async (t) => {
  setup(t);
  const state: Record<string, unknown> = { catalogue: packet, plan: [beer] };
  let hold = false;
  let release!: () => void;
  let pending = false;
  const app = mount({
    state,
    write: async (key, value) => {
      if (hold && key === 'plan' && (value as PlannedBeer[])[0]?.done) {
        pending = true;
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      }
    },
  });
  t.after(app.close);
  await flush();
  hold = true;
  app.value.toggle(beer.id);
  await flush();
  assert.equal(pending, true);
  app.value.remove(beer.id);
  await flush();
  assert.deepEqual(app.value.plan, []);
  release();
  await flush();
  assert.deepEqual(state.plan, []);
  app.close();
  const restarted = mount({ state });
  t.after(restarted.close);
  await flush();
  assert.deepEqual(restarted.value.plan, []);
});
