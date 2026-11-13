import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  chooseStops,
  corridorStops,
  planBeerRoute,
  walkingDirectionsUrl,
  type RouteStop,
  type WalkingClient,
  type WalkingMatrix,
} from '../src/lib/routes';
import { withinCity } from '../src/lib/cities';
import type { Venue } from '../src/lib/domain';
const venue = (id: string, price: number, latitude = 59.91, longitude = 10.75): Venue => ({
  id,
  name: 'Bar ' + id,
  address: 'Oslo',
  latitude,
  longitude,
  offers: [
    {
      id,
      beer: 'Pils',
      price,
      ml: 500,
      checkedAt: '2026-10-16',
      condition: 'Regular menu price',
      source: 'https://example.org',
      sourceKind: 'menu',
    },
  ],
});
const candidates = [venue('cheap', 50), venue('mid', 70), venue('dear', 100)].map((venue) => ({
  venue,
  offer: venue.offers[0],
}));
const matrix = (durations: (number | null)[][]): WalkingMatrix => ({
  durations,
  distances: durations,
});
test('walking-time budget excludes a cheap but unreachable detour and selects the cheapest feasible pair', () => {
  const m = matrix([
    [0, 200, 30, 35, 100],
    [200, 0, 200, 200, 200],
    [30, 200, 0, 20, 70],
    [35, 200, 20, 0, 65],
    [100, 200, 70, 65, 0],
  ]);
  assert.deepEqual(chooseStops(candidates, m, 2, 140, 0).sort(), [1, 2]);
  assert.deepEqual(chooseStops(candidates, m, 1, 140, 0), [1]);
});
test('uses directed walking costs and finds the efficient stop order without duplicates', () => {
  const m = matrix([
    [0, 20, 10, 200, 100],
    [100, 0, 100, 100, 10],
    [100, 10, 0, 100, 20],
    [200, 100, 100, 0, 200],
    [100, 100, 100, 200, 0],
  ]);
  assert.deepEqual(chooseStops(candidates, m, 2, 35, 0), [1, 0]);
  assert.equal(new Set(chooseStops(candidates, m, 5, 1000, 0)).size, 3);
});
test('unreachable/null routes and impossible budgets never produce a stop', () => {
  const m = matrix([
    [0, null, 200],
    [null, 0, null],
    [200, null, 0],
  ]);
  assert.deepEqual(chooseStops(candidates.slice(0, 1), m, 1, 1000, 0), []);
});
test('corridor follows a bent walking path rather than its straight endpoint chord', () => {
  const walk = {
    coordinates: [
      [10.73, 59.91],
      [10.73, 59.92],
      [10.75, 59.92],
    ] as [number, number][],
    distance: 2000,
    duration: 1600,
  };
  assert.deepEqual(
    corridorStops(
      [venue('near', 70, 59.9199, 10.74), venue('far', 40, 59.915, 10.74)],
      walk,
      new Date(),
      0,
    ).map((s) => s.venue.id),
    ['near'],
  );
});
test('uses authoritative menu pricing and keeps the actual-500ml preference', () => {
  const v = venue('menu', 120);
  v.offers.push({ ...v.offers[0], id: 'guide-cheap', price: 20, sourceKind: 'guide' });
  v.offers[0].ml = 400;
  const walk = {
    coordinates: [
      [10.74, 59.91],
      [10.76, 59.91],
    ] as [number, number][],
    distance: 1000,
    duration: 800,
  };
  assert.equal(corridorStops([v], walk, new Date(), 10)[0].offer.price, 120);
  assert.equal(corridorStops([v], walk, new Date(), 10, true).length, 0);
});
test('final foot route is rechecked against budget and removes stops if snapping adds unexpected time', async () => {
  const start = { id: 'a', name: 'A', latitude: 59.91, longitude: 10.74 },
    end = { id: 'b', name: 'B', latitude: 59.91, longitude: 10.76 };
  let calls = 0;
  const direct = {
    coordinates: [
      [10.74, 59.91],
      [10.76, 59.91],
    ] as [number, number][],
    distance: 1000,
    duration: 800,
  };
  const client: WalkingClient = {
    walk: async () => {
      calls++;
      return calls === 1 ? direct : { ...direct, duration: 2000 };
    },
    matrix: async () =>
      matrix([
        [0, 400, 800],
        [400, 0, 400],
        [800, 400, 0],
      ]),
  };
  const result = await planBeerRoute(
    { start, end, venues: [venue('x', 60)], stopCount: 1, maxExtraMinutes: 5 },
    client,
  );
  assert.equal(result.stops.length, 0);
  assert.equal(result.walk.duration, 800);
  assert.equal(calls, 2);
  assert.equal(result.minSpacingMeters, 0);
  assert.equal(result.mode, 'cheapest');
});
test('route request fails clearly without a walking service and directions keep walking mode and waypoint order', async () => {
  const start = { id: 'a', name: 'A', latitude: 59.91, longitude: 10.74 },
    end = { id: 'b', name: 'B', latitude: 59.92, longitude: 10.76 };
  const client: WalkingClient = {
    walk: async () => {
      throw new Error('Offline');
    },
    matrix: async () => {
      throw new Error('not reached');
    },
  };
  await assert.rejects(
    planBeerRoute({ start, end, venues: [], stopCount: 3, maxExtraMinutes: 10 }, client),
    /Offline/,
  );
  assert.equal(withinCity({ latitude: 0, longitude: 0 }, 'oslo'), false);
  const u = new URL(
    walkingDirectionsUrl({
      start,
      end,
      stops: candidates.slice(0, 2) as RouteStop[],
      walk: { coordinates: [], distance: 0, duration: 0 },
      direct: { coordinates: [], distance: 0, duration: 0 },
      considered: 2,
      requestedStops: 2,
      maxExtraSeconds: 600,
    }),
  );
  assert.equal(u.searchParams.get('travelmode'), 'walking');
  assert.equal(u.searchParams.get('waypoints')?.split('|').length, 2);
  const apple = new URL(
    walkingDirectionsUrl(
      {
        start,
        end,
        stops: candidates.slice(0, 2) as RouteStop[],
        walk: { coordinates: [], distance: 0, duration: 0 },
        direct: { coordinates: [], distance: 0, duration: 0 },
        considered: 2,
        requestedStops: 2,
        maxExtraSeconds: 600,
      },
      'apple',
    ),
  );
  assert.equal(apple.origin, 'https://maps.apple.com');
  assert.equal(apple.searchParams.get('mode'), 'walking');
  assert.equal(apple.searchParams.get('source'), u.searchParams.get('origin'));
  assert.equal(apple.searchParams.get('destination'), u.searchParams.get('destination'));
  assert.deepEqual(
    apple.searchParams.getAll('waypoint'),
    u.searchParams.get('waypoints')!.split('|'),
  );
});

test('spread mode prefers separated bars over adjacent cheaper bars using walking distances', () => {
  const venues = [venue('cheap-a', 50), venue('cheap-b', 51), venue('further', 70)].map(
    (venue) => ({ venue, offer: venue.offers[0] }),
  );
  const m = matrix([
    [0, 10, 11, 30, 60],
    [10, 0, 1, 20, 50],
    [11, 1, 0, 19, 49],
    [30, 20, 19, 0, 30],
    [60, 50, 49, 30, 0],
  ]);
  m.distances = [
    [0, 100, 110, 600, 1000],
    [100, 0, 20, 600, 900],
    [110, 20, 0, 580, 890],
    [600, 600, 580, 0, 500],
    [1000, 900, 890, 500, 0],
  ];
  assert.deepEqual(chooseStops(venues, m, 2, 100, 0).sort(), [0, 1]);
  assert.deepEqual(chooseStops(venues, m, 2, 100, 500).sort(), [0, 2]);
  // Identical venue coordinates do not override genuine walking-network distances.
  assert.equal(chooseStops(venues, m, 3, 100, 500).length, 2);
  assert.equal(chooseStops(venues, m, 3, 100, 800).length, 1);
});
test('spacing never relaxes for null or short walking paths, even for nonconsecutive stops', () => {
  const m = matrix(Array.from({ length: 5 }, () => Array(5).fill(10)));
  m.distances = [
    [0, 100, 600, 900, 1000],
    [100, 0, 600, 100, 900],
    [600, 600, 0, 600, 600],
    [900, 100, 600, 0, 100],
    [1000, 900, 600, 100, 0],
  ];
  assert.equal(chooseStops(candidates, m, 3, 100, 500).length, 2);
  m.distances[1][2] = null;
  assert.deepEqual(
    chooseStops(
      candidates.slice(0, 2),
      {
        durations: m.durations.map((r) => r.slice(0, 4)).slice(0, 4),
        distances: m.distances.map((r) => r.slice(0, 4)).slice(0, 4),
      },
      2,
      100,
      500,
    ),
    [0],
  );
});
test('spread shortlist includes bars further along the route beyond the cheapest cluster', () => {
  const walk = {
    coordinates: [
      [10.73, 59.91],
      [10.79, 59.91],
    ] as [number, number][],
    distance: 3400,
    duration: 2400,
  };
  const venues = Array.from({ length: 30 }, (_, i) =>
    venue('cluster-' + i, 40 + i / 10, 59.91, 10.731 + i * 0.00001),
  );
  venues.push(venue('middle', 80, 59.91, 10.76), venue('finish', 90, 59.91, 10.785));
  const spread = corridorStops(venues, walk, new Date(), 600, false, 500);
  assert.equal(spread.length, 24);
  assert.ok(spread.some((s) => s.venue.id === 'middle'));
  assert.ok(spread.some((s) => s.venue.id === 'finish'));
  assert.ok(
    !corridorStops(venues, walk, new Date(), 600, false, 0).some((s) => s.venue.id === 'middle'),
  );
});

test('dismissing pubs replans with alternatives and never restores earlier dismissals', async () => {
  const start = { id: 'a', name: 'A', latitude: 59.91, longitude: 10.74 },
    end = { id: 'b', name: 'B', latitude: 59.91, longitude: 10.76 };
  const direct = {
    coordinates: [
      [10.74, 59.91],
      [10.76, 59.91],
    ] as [number, number][],
    distance: 1000,
    duration: 800,
  };
  const venues = [venue('cheap', 50), venue('mid', 70), venue('dear', 100)];
  let matrixIds: string[] = [];
  const client: WalkingClient = {
    walk: async (points) => ({
      ...direct,
      coordinates: points.map((p) => [p.longitude, p.latitude]),
    }),
    matrix: async (points) => {
      matrixIds = points.map((p) => p.id);
      return matrix(points.map((_, i) => points.map((_, j) => (i === j ? 0 : 200))));
    },
  };
  const options = {
    start,
    end,
    venues,
    stopCount: 2,
    maxExtraMinutes: 5,
    minSpacingMeters: 0,
    exactHalf: true,
  };
  const first = await planBeerRoute(options, client);
  assert.deepEqual(
    first.stops.map((s) => s.venue.id),
    ['cheap', 'mid'],
  );
  const second = await planBeerRoute({ ...options, excludedVenueIds: ['cheap'] }, client);
  assert.deepEqual(
    second.stops.map((s) => s.venue.id),
    ['mid', 'dear'],
  );
  assert.ok(!matrixIds.includes('venue-cheap'));
  assert.deepEqual(second.excludedVenueIds, ['cheap']);
  assert.equal(second.exactHalf, true);
  const third = await planBeerRoute(
    { ...options, excludedVenueIds: [...second.excludedVenueIds!, 'mid'] },
    client,
  );
  assert.deepEqual(
    third.stops.map((s) => s.venue.id),
    ['dear'],
  );
  assert.equal(third.requestedStops, 2);
  assert.ok(third.walk.duration <= third.direct.duration + third.maxExtraSeconds);
  const empty = await planBeerRoute(
    { ...options, excludedVenueIds: ['cheap', 'mid', 'dear'] },
    client,
  );
  assert.deepEqual(empty.stops, []);
  assert.deepEqual(empty.walk, direct);
  assert.equal(empty.considered, 0);
  const restored = await planBeerRoute({ ...options, excludedVenueIds: [] }, client);
  assert.deepEqual(
    restored.stops.map((s) => s.venue.id),
    ['cheap', 'mid'],
  );
});

test('dismissals are applied before the candidate limit so another pub can fill the route', async () => {
  const start = { id: 'a', name: 'A', latitude: 59.91, longitude: 10.74 },
    end = { id: 'b', name: 'B', latitude: 59.91, longitude: 10.76 };
  const direct = {
    coordinates: [
      [10.74, 59.91],
      [10.76, 59.91],
    ] as [number, number][],
    distance: 1000,
    duration: 800,
  };
  const venues = Array.from({ length: 25 }, (_, i) => venue('pub-' + i, 50 + i));
  const client: WalkingClient = {
    walk: async () => direct,
    matrix: async (points) => matrix(points.map(() => points.map(() => 100))),
  };
  const result = await planBeerRoute(
    {
      start,
      end,
      venues,
      stopCount: 1,
      maxExtraMinutes: 5,
      minSpacingMeters: 0,
      excludedVenueIds: venues.slice(0, 24).map((v) => v.id),
    },
    client,
  );
  assert.deepEqual(
    result.stops.map((s) => s.venue.id),
    ['pub-24'],
  );
});

test('planning, sharing and server validation retain eight stops instead of silently truncating to five', async () => {
  const start = { id: 'start', name: 'Start', latitude: 59.91, longitude: 10.74 };
  const end = { id: 'end', name: 'End', latitude: 59.91, longitude: 10.76 };
  const venues = Array.from({ length: 8 }, (_, i) =>
    venue('stop-' + i, 50 + i, 59.91, 10.741 + i * 0.001),
  );
  const plan = await planBeerRoute(
    { start, end, venues, stopCount: 8, maxExtraMinutes: 30, minSpacingMeters: 0 },
    {
      walk: async (points) => ({
        coordinates: points.map((p) => [p.longitude, p.latitude]),
        distance: 2000,
        duration: 1000,
      }),
      matrix: async (points) => ({
        durations: points.map((_, i) => points.map((_, j) => (i === j ? 0 : 10))),
        distances: points.map((_, i) => points.map((_, j) => (i === j ? 0 : 100))),
      }),
    },
  );
  assert.equal(plan.requestedStops, 8);
  assert.equal(plan.stops.length, 8);
  assert.equal(new Set(plan.stops.map((s) => s.venue.id)).size, 8);
  const { isRoutePlan } = await import('../src/lib/route-sharing');
  assert.equal(isRoutePlan(plan), true);
  const { parseInput, routeSchema } = await import('../convex/validation');
  const saved = parseInput(routeSchema, {
    action: 'save',
    id: 'eight-stops',
    name: 'Eight stops',
    plan,
  });
  assert.equal(saved.action, 'save');
  if (saved.action === 'save') assert.equal(saved.plan.stops.length, 8);
});

test('by default the planner fills ten requested stops when they fit the walking budget', async () => {
  const start = { id: 'start', name: 'Start', latitude: 59.91, longitude: 10.74 };
  const end = { id: 'end', name: 'End', latitude: 59.91, longitude: 10.76 };
  const venues = Array.from({ length: 12 }, (_, i) =>
    venue('stop-' + i, 50 + i, 59.91, 10.741 + i * 0.0015),
  );
  const plan = await planBeerRoute(
    { start, end, venues, stopCount: 10, maxExtraMinutes: 10 },
    {
      walk: async (points) => ({
        coordinates: points.map((p) => [p.longitude, p.latitude]),
        distance: 2000,
        duration: 1000 + (points.length - 2) * 20,
      }),
      // Neighbouring bars are 100 m apart: closer than the old 500 m spread rule.
      matrix: async (points) => ({
        durations: points.map((_, i) => points.map((_, j) => (i === j ? 0 : 60))),
        distances: points.map((_, i) => points.map((_, j) => (i === j ? 0 : 100))),
      }),
    },
  );
  assert.equal(plan.minSpacingMeters, 0);
  assert.equal(plan.stops.length, 10);
});
