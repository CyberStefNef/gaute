import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BOOTSTRAP_CITIES,
  CITY_IDS,
  CITIES,
  cityForVenue,
  currencyTotals,
  findCityForVenue,
  installCatalogueCities,
  plannedCurrency,
  type City,
} from '../src/lib/cities';
import { isRoutePlan } from '../src/lib/route-sharing';
import type { RoutePlan } from '../src/lib/routes';
import { restoreState } from '../src/lib/restore-state';
import { SharedQueueSync } from '../src/lib/shared-queue';
import { SHARED_BASE_URL, type SharedSession } from '../src/lib/shared-protocol';

const city: City = {
  ...BOOTSTRAP_CITIES.lund,
  id: 'persisted-future-city',
  name: 'Future city',
  localName: 'Future city',
  center: { latitude: 60, longitude: 17 },
  bounds: [16.9, 59.9, 17.1, 60.1],
};
const planned = {
  id: 'beer',
  venueId: city.id + '-pub',
  city: city.id,
  currency: 'EUR' as const,
  venue: 'Future pub',
  beer: 'Pils',
  price: 65,
  ml: 500,
  done: false,
  note: '',
  condition: 'Regular price',
  addedAt: '2026-10-22',
};
const walk = {
  coordinates: [
    [17, 60],
    [17.001, 60.001],
  ] as [number, number][],
  duration: 120,
  distance: 150,
};
const route: RoutePlan = {
  start: { id: 'start', name: 'Start', ...city.center },
  end: { id: 'end', name: 'Finish', latitude: 60.001, longitude: 17.001 },
  walk,
  direct: walk,
  stops: [],
  considered: 0,
  requestedStops: 1,
  maxExtraSeconds: 600,
};
function bootstrap(t: { after: (fn: () => void) => void }) {
  const previous = CITY_IDS.map((id) => CITIES[id]);
  installCatalogueCities({});
  t.after(() => installCatalogueCities({ cities: previous }));
}

test('saved and incoming group items can identify an unavailable city without inventing a currency', (t) => {
  bootstrap(t);
  const registry = BOOTSTRAP_CITIES;
  assert.equal(findCityForVenue({ id: planned.venueId, city: planned.city }, registry), undefined);
  assert.throws(() => cityForVenue({ id: planned.venueId, city: planned.city }, registry));
  assert.equal(plannedCurrency(planned), 'EUR');
  assert.deepEqual(
    currencyTotals([
      planned,
      { ...planned, id: 'second', price: 4.5 },
      { ...planned, currency: 'NOK', price: 80 },
    ]),
    [
      { currency: 'EUR', total: 69.5 },
      { currency: 'NOK', total: 80 },
    ],
  );
  assert.equal(plannedCurrency({ venueId: 'unseen-pub', city: 'not-downloaded' }), undefined);
  assert.equal(
    plannedCurrency({ venueId: '759' }),
    'NOK',
    'Original Oslo plans retain their legacy context',
  );
});

test('saved future and retired city routes remain readable while current planning coverage is separate', (t) => {
  bootstrap(t);
  assert.equal(isRoutePlan(route), false);
  assert.equal(isRoutePlan(route, { requireCoverage: false }), true);
  installCatalogueCities({ cities: [...Object.values(BOOTSTRAP_CITIES), city] });
  assert.equal(isRoutePlan(route), true);
  installCatalogueCities({});
  assert.equal(isRoutePlan(route), false);
  assert.equal(isRoutePlan(route, { requireCoverage: false }), true);
  assert.deepEqual(route.walk.coordinates, [
    [17, 60],
    [17.001, 60.001],
  ]);
});

test('read-only route validation still rejects malformed geometry without current city metadata', () => {
  for (const value of [
    { ...route, start: null },
    { ...route, end: { ...route.end, latitude: Infinity } },
    { ...route, end: { ...route.end, longitude: 181 } },
    { ...route, end: { ...route.end, latitude: 91 } },
    {
      ...route,
      walk: {
        ...walk,
        coordinates: [
          [17, 60],
          [NaN, 60],
        ],
      },
    },
    { ...route, direct: { ...walk, coordinates: [null, [17, 60]] } },
    { ...route, direct: { ...walk, duration: -1 } },
    { ...route, stops: [{ venue: { id: 'broken' } }] },
  ])
    assert.equal(isRoutePlan(value, { requireCoverage: false }), false);
});

test('future city IDs survive offline personal restore while malformed city or currency fields protect the saved plan', async () => {
  const restored = await restoreState(async <T>(key: string) =>
    key === 'plan' ? ([planned] as T) : null,
  );
  assert.equal(restored.planReadable, true);
  assert.equal(restored.plan?.[0].city, city.id);
  assert.equal(restored.plan?.[0].currency, 'EUR');
  for (const broken of [
    { ...planned, city: {} },
    { ...planned, city: '__proto__' },
    { ...planned, city: 'outside/city' },
    { ...planned, currency: 'unknown' },
    { ...planned, currency: {} },
  ]) {
    const result = await restoreState(async <T>(key: string) =>
      key === 'plan' ? ([broken] as T) : null,
    );
    assert.equal(result.planReadable, false);
    assert.equal(result.plan, null);
  }
});

test('offline shared hydration retains future-city items and saved routes before catalogue metadata arrives', async () => {
  const session: SharedSession = {
    token: 'a'.repeat(43),
    baseUrl: SHARED_BASE_URL,
    installationId: 'offline-device',
    outbox: [],
    snapshot: {
      revision: 1,
      items: [{ ...planned, rank: 0 }],
      metadata: {
        members: [],
        adminMemberId: 'member',
        rounds: [],
        routes: [{ id: 'saved', name: 'Future walk', createdAt: '2026-10-22', plan: route }],
      },
    },
  };
  const state: Record<string, unknown> = { convexSession: session };
  let visible: (typeof planned)[] = [];
  let requests = 0;
  const queue = new SharedQueueSync(
    (plan) => {
      visible = (plan ?? []) as (typeof planned)[];
    },
    {
      readState: async <T>(key: string) => (state[key] ?? null) as T | null,
      writeState: async (key, value) => {
        state[key] = value;
      },
      request: async () => {
        requests++;
        throw Error('Offline');
      },
      subscribe: () => {
        requests++;
        return () => {};
      },
      close: () => {},
    },
  );
  await queue.hydrate();
  assert.equal(requests, 0);
  assert.equal(visible[0].city, city.id);
  assert.equal(visible[0].currency, 'EUR');
  assert.equal(queue.session?.snapshot.metadata?.routes[0].plan, route);
  assert.equal(
    isRoutePlan(queue.session?.snapshot.metadata?.routes[0].plan, { requireCoverage: false }),
    true,
  );
});

test('saved route validation respects declared city membership in overlapping Lund and Malmö bounds', (t) => {
  bootstrap(t);
  const start = {
    id: 'lund-start',
    name: 'Lund start',
    city: 'lund',
    latitude: 55.6,
    longitude: 13.12,
  };
  const end = { id: 'lund-end', name: 'Lund end', city: 'lund', latitude: 55.7, longitude: 13.2 };
  const path = {
    distance: 1000,
    duration: 1000,
    coordinates: [
      [start.longitude, start.latitude],
      [end.longitude, end.latitude],
    ],
  };
  const saved = { ...route, start, end, walk: path, direct: path };
  assert.equal(isRoutePlan(saved), true);
  assert.equal(isRoutePlan({ ...saved, end: { ...end, city: 'malmo' } }), false);
  assert.equal(
    isRoutePlan({ ...saved, end: { ...end, city: 'malmo' } }, { requireCoverage: false }),
    false,
  );
  const future = {
    ...saved,
    start: { ...start, city: 'not-downloaded' },
    end: { ...end, city: 'not-downloaded' },
  };
  assert.equal(isRoutePlan(future), false);
  assert.equal(isRoutePlan(future, { requireCoverage: false }), true);
  for (const invalid of ['__proto__', 'Uppercase', 'not/a/city', {}])
    assert.equal(
      isRoutePlan(
        { ...saved, start: { ...start, city: invalid }, end: { ...end, city: invalid } },
        { requireCoverage: false },
      ),
      false,
    );
});
