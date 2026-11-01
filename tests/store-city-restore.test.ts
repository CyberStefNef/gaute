import { mountStore as mount } from './helpers/store-provider';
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
  for (let i = 0; i < 6; i++) await new Promise<void>((resolve) => setImmediate(resolve));
};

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
  assert.equal(
    app.writes.some(([key]) => key === 'plan'),
    false,
    'Hydration must not rewrite a stale render snapshot',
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
    assert.equal(await app.value.refresh(), undefined, 'No refresh before hydration');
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
