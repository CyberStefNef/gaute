import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  chooseStops,
  corridorStops,
  MAX_ROUTE_STOPS,
  planBeerRoute,
  walkingDirectionsUrl,
  type RoutePlace,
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
  assert.deepEqual(chooseStops(candidates, m, 2, 140).sort(), [1, 2]);
  assert.deepEqual(chooseStops(candidates, m, 1, 140), [1]);
});
test('uses directed walking costs and finds the efficient stop order without duplicates', () => {
  const m = matrix([
    [0, 20, 10, 200, 100],
    [100, 0, 100, 100, 10],
    [100, 10, 0, 100, 20],
    [200, 100, 100, 0, 200],
    [100, 100, 100, 200, 0],
  ]);
  assert.deepEqual(chooseStops(candidates, m, 2, 35), [1, 0]);
  assert.equal(new Set(chooseStops(candidates, m, 5, 1000)).size, 3);
});
test('unreachable/null routes and impossible budgets never produce a stop', () => {
  const m = matrix([
    [0, null, 200],
    [null, 0, null],
    [200, null, 0],
  ]);
  assert.deepEqual(chooseStops(candidates.slice(0, 1), m, 1, 1000), []);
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

test('chooses as many stops as fit, then the cheapest set, like an exhaustive search', () => {
  let seed = 3;
  const random = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  for (let run = 0; run < 40; run++) {
    const n = 9,
      points = [
        { x: 0, y: 0 },
        ...Array.from({ length: n }, () => ({
          x: random() * 2000,
          y: (random() - 0.5) * 800,
        })),
        { x: 2000, y: 0 },
      ];
    const m = matrix(
      points.map((a) => points.map((b) => (Math.abs(a.x - b.x) + Math.abs(a.y - b.y)) / 1.4)),
    );
    const stops = Array.from({ length: n }, (_, i) =>
      venue('v' + i, 50 + Math.floor(random() * 60)),
    ).map((venue) => ({ venue, offer: venue.offers[0] }));
    const wanted = 2 + (run % 6),
      budget = 2000 / 1.4 + 120 + random() * 600;
    // Quickest walk through every subset ending at each stop.
    const quickest = Array.from({ length: 1 << n }, () => Array(n).fill(Infinity));
    for (let i = 0; i < n; i++) quickest[1 << i][i] = m.durations[0][i + 1]!;
    for (let mask = 1; mask < 1 << n; mask++)
      for (let i = 0; i < n; i++)
        if (quickest[mask][i] < Infinity)
          for (let j = 0; j < n; j++)
            if (!(mask & (1 << j)))
              quickest[mask | (1 << j)][j] = Math.min(
                quickest[mask | (1 << j)][j],
                quickest[mask][i] + m.durations[i + 1][j + 1]!,
              );
    let most = 0,
      cheapest = 0;
    for (let mask = 1; mask < 1 << n; mask++) {
      const members = stops.filter((_, i) => mask & (1 << i)),
        fits = quickest[mask].some((t, i) => t + m.durations[i + 1][n + 1]! <= budget);
      if (!fits || members.length > wanted) continue;
      const cost = members.reduce((sum, s) => sum + s.offer.price, 0);
      if (members.length > most || (members.length === most && cost < cheapest))
        [most, cheapest] = [members.length, cost];
    }
    const chosen = chooseStops(stops, m, wanted, budget);
    assert.equal(chosen.length, most);
    assert.equal(
      chosen.reduce((sum, i) => sum + stops[i].offer.price, 0),
      cheapest,
    );
    const rows = [0, ...chosen.map((i) => i + 1), n + 1];
    assert.ok(rows.slice(1).reduce((t, row, i) => t + m.durations[rows[i]][row]!, 0) <= budget);
  }
});
test('the shortlist keeps bars on the walk when cheaper bars need long detours', () => {
  const walk = {
    coordinates: [
      [10.73, 59.91],
      [10.79, 59.91],
    ] as [number, number][],
    distance: 3400,
    duration: 2400,
  };
  // 450 m north of the walk: inside the +10 min corridor, but one detour uses the budget.
  const far = Array.from({ length: 30 }, (_, i) =>
    venue('far-' + i, 40 + i / 10, 59.914, 10.731 + i * 0.0019),
  );
  const near = Array.from({ length: 8 }, (_, i) =>
    venue('near-' + i, 80 + i, 59.91, 10.735 + i * 0.006),
  );
  const ids = (wanted: number) =>
    corridorStops([...far, ...near], walk, new Date(), 600, false, undefined, wanted).map(
      (s) => s.venue.id,
    );
  assert.equal(ids(8).length, 24);
  assert.deepEqual(
    ids(8).filter((id) => id.startsWith('near')),
    near.map((v) => v.id),
  );
  // One stop needs no reserved bars on the walk beyond the cheapest close one.
  assert.deepEqual(
    ids(1).filter((id) => id.startsWith('near')),
    ['near-0'],
  );
});
test('fills the requested stops along the walk when cheaper bars sit up long side streets', async () => {
  const start = {
    id: 'start',
    name: 'Start',
    latitude: 59.91,
    longitude: 10.73,
  };
  const end = { id: 'end', name: 'End', latitude: 59.91, longitude: 10.79 };
  const far = Array.from({ length: 30 }, (_, i) =>
    venue('far-' + i, 40 + i, 59.914, 10.731 + i * 0.0019),
  );
  const near = Array.from({ length: 8 }, (_, i) =>
    venue('near-' + i, 80 + i, 59.91, 10.735 + i * 0.006),
  );
  // Each far bar is a separate 5 minute walk off the route, each way.
  const seconds = (a: RoutePlace, b: RoutePlace) =>
    a === b
      ? 0
      : (Math.abs(a.longitude - b.longitude) * 55800) / 1.4 +
        300 * (Number(a.id.startsWith('venue-far')) + Number(b.id.startsWith('venue-far')));
  const client: WalkingClient = {
    walk: async (points) => ({
      coordinates: points.map((p) => [p.longitude, p.latitude]),
      distance: 3400,
      duration: points.slice(1).reduce((t, p, i) => t + seconds(points[i], p), 0),
    }),
    matrix: async (points) => matrix(points.map((a) => points.map((b) => seconds(a, b)))),
  };
  const plan = await planBeerRoute(
    {
      start,
      end,
      venues: [...far, ...near],
      stopCount: 8,
      maxExtraMinutes: 10,
    },
    client,
  );
  assert.equal(plan.stops.length, 8);
  assert.deepEqual(
    plan.stops.map((s) => s.venue.id),
    ['far-0', 'near-0', 'near-1', 'near-2', 'near-3', 'near-4', 'near-5', 'near-6'],
  );
  assert.ok(plan.walk.duration <= plan.direct.duration + plan.maxExtraSeconds);
  const capped = await planBeerRoute(
    { start, end, venues: near, stopCount: 40, maxExtraMinutes: 10 },
    client,
  );
  assert.equal(capped.requestedStops, MAX_ROUTE_STOPS);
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
    { start, end, venues, stopCount: 8, maxExtraMinutes: 30 },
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
  assert.equal(plan.stops.length, 10);
});
