import test from 'node:test';
import assert from 'node:assert/strict';
import { QueryClient, onlineManager } from '@tanstack/react-query';
import { mountStore } from './helpers/store-provider';
import { catalogueServer } from './helpers/catalogue-server';
import { cityCatalogueKey } from '../src/lib/catalogue-query';
import * as cities from '../src/lib/cities';
import type { Catalogue, Venue } from '../src/lib/domain';

// The actual Catalogue and Store Providers against an actual QueryClient: the
// observers, retries and the offline pause are TanStack Query's own.

const coverage = ['oslo', 'gothenburg', 'lund'].map((id) => cities.BOOTSTRAP_CITIES[id]);
const venue = (city: string): Venue => ({
  id: `${city}-pub`,
  city,
  name: `${city} pub`,
  address: 'Main Street 1',
  latitude: null as unknown as number,
  longitude: null as unknown as number,
  offers: [
    {
      id: `${city}-offer`,
      beer: 'Pilsner',
      price: 80,
      ml: 500,
      condition: 'All day',
      checkedAt: '2026-10-01',
      sourceKind: 'menu',
    },
  ],
});
const world: Catalogue = {
  cities: coverage,
  fetchedAt: '2026-10-22T08:00:00Z',
  source: 'Server data',
  venues: coverage.map((city) => venue(city.id)),
};
const saved = (city: string) => ({
  version: 2,
  city,
  currencies: 'NOK,SEK,DKK,EUR,GBP',
  etag: `"${city}-1"`,
  ...world,
  venues: [venue(city)],
});
const shownCities = (catalogue: Catalogue) =>
  [...new Set(catalogue.venues.map((row) => row.city))].sort();

async function until(check: () => boolean, timeoutMs = 3000) {
  const started = Date.now();
  while (!check()) {
    assert.ok(Date.now() - started < timeoutMs, 'condition not reached');
    await new Promise<void>((resolve) => setTimeout(resolve, 2));
  }
}

function setup(t: { after: (fn: () => void) => void }, online: boolean) {
  const previous = cities.CITY_IDS.map((id) => cities.CITIES[id]);
  const wasOnline = onlineManager.isOnline();
  cities.installCatalogueCities({});
  onlineManager.setOnline(online);
  const client = new QueryClient({ defaultOptions: { queries: { retryDelay: 0 } } });
  client.mount();
  t.after(() => {
    client.unmount();
    client.clear();
    onlineManager.setOnline(wasOnline);
    cities.installCatalogueCities({ cities: previous });
  });
  return client;
}

test('an offline cold start keeps Query paused and still restores every saved city', async (t) => {
  const client = setup(t, false);
  const requests: string[] = [];
  t.mock.method(
    globalThis,
    'fetch',
    catalogueServer(
      () => world,
      (city) => {
        requests.push(city);
      },
    ),
  );
  const state: Record<string, unknown> = { city: 'gothenburg' };
  for (const city of ['oslo', 'gothenburg', 'lund']) state[cityCatalogueKey(city)] = saved(city);
  const app = mountStore({ state, queryClient: client });
  t.after(app.close);
  await until(() => shownCities(app.value.catalogue).length === 3);
  assert.deepEqual(shownCities(app.value.catalogue), ['gothenburg', 'lund', 'oslo']);
  assert.equal(app.value.cataloguePaused, true, 'Query is actually paused offline');
  assert.deepEqual(requests, []);
  await until(() => !app.value.partial);
  assert.equal(app.value.incomplete, false);
  assert.equal(app.value.message, 'Saved prices');
  assert.equal(app.value.city, 'gothenburg');

  // Reconnecting resumes the paused query: the saved city first, with its validator.
  onlineManager.setOnline(true);
  await until(() => requests.length === 3);
  assert.equal(requests[0], 'gothenburg');
  await until(() => app.value.message === 'Prices synced');
});

test('an offline start missing a city settles as incomplete instead of loading forever', async (t) => {
  const client = setup(t, false);
  t.mock.method(
    globalThis,
    'fetch',
    catalogueServer(() => world),
  );
  const state: Record<string, unknown> = {
    city: 'oslo',
    [cityCatalogueKey('oslo')]: saved('oslo'),
  };
  const app = mountStore({ state, queryClient: client });
  t.after(app.close);
  await until(() => app.value.catalogue.venues.length > 0);
  await until(() => !app.value.partial);
  assert.equal(app.value.incomplete, true, 'search can say what is missing and offer Retry');
  assert.equal(app.value.cataloguePaused, true);
  onlineManager.setOnline(true);
  await until(() => shownCities(app.value.catalogue).length === 3);
  await until(() => !app.value.incomplete && !app.value.partial);
});

test('a saved non-Oslo city is the first city requested and restored on a cold start', async (t) => {
  const client = setup(t, true);
  const requests: string[] = [];
  t.mock.method(
    globalThis,
    'fetch',
    catalogueServer(
      () => world,
      (city) => {
        requests.push(city);
      },
    ),
  );
  const restored: string[] = [];
  const state: Record<string, unknown> = {
    city: 'lund',
    [cityCatalogueKey('lund')]: saved('lund'),
    [cityCatalogueKey('oslo')]: saved('oslo'),
  };
  const app = mountStore({
    state,
    queryClient: client,
    // Settings storage answers after the first render and its effects.
    read: async (key) => {
      if (key.startsWith('catalogue:v2:')) restored.push(key.slice('catalogue:v2:'.length));
      await new Promise((resolve) => setTimeout(resolve, 20));
      return state[key] ?? null;
    },
  });
  t.after(app.close);
  await until(() => requests.length > 0);
  assert.equal(requests[0], 'lund', 'the default Oslo selection never jumps ahead');
  assert.equal(restored[0], 'lund');
  await until(() => app.value.city === 'lund' && app.value.message === 'Prices synced');
});

test('a failed refresh of the selected city stays reported while other cities publish', async (t) => {
  const client = setup(t, true);
  t.mock.method(
    globalThis,
    'fetch',
    catalogueServer(
      () => world,
      (city) => (city === 'oslo' ? Response.json({}, { status: 503 }) : undefined),
    ),
  );
  const state: Record<string, unknown> = {
    city: 'oslo',
    [cityCatalogueKey('oslo')]: saved('oslo'),
  };
  const app = mountStore({ state, queryClient: client });
  t.after(app.close);
  await until(() => shownCities(app.value.catalogue).length === 3);
  await until(() => !app.value.refreshing && !app.value.partial);
  // Published Gothenburg and Lund prices must not turn the failure into success.
  assert.equal(app.value.message, 'Price refresh failed');
  assert.ok(shownCities(app.value.catalogue).includes('oslo'), 'saved Oslo prices stay usable');
  assert.equal(await app.value.refresh(), undefined, 'an explicit refresh reports the failure');
  const linked = await app.value.refresh('lund');
  assert.ok(linked, 'a link to a city that loaded is not blocked by Oslo');
});

test('a linked venue whose city failed in the background is a retryable failure, not missing', async (t) => {
  const client = setup(t, true);
  let lundDown = true;
  t.mock.method(
    globalThis,
    'fetch',
    catalogueServer(
      () => world,
      (city) => (lundDown && city === 'lund' ? Response.json({}, { status: 503 }) : undefined),
    ),
  );
  const app = mountStore({ state: { city: 'oslo' }, queryClient: client });
  t.after(app.close);
  await until(() => app.value.message === 'Prices synced');
  assert.equal(await app.value.refresh('lund'), undefined);
  assert.equal(app.value.incomplete, true);
  lundDown = false;
  const recovered = await app.value.refresh('lund');
  assert.ok(recovered?.venues.some((row: Venue) => row.id === 'lund-pub'));
  assert.equal(app.value.incomplete, false);
});
