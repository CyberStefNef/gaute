import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  queueVisits,
  queueMarkers,
  queueRouteKey,
  queueRoutePoints,
  walkQueue,
} from '../src/lib/queue-route';
import type { PlannedBeer, Venue } from '../src/lib/domain';
import type { WalkingClient } from '../src/lib/routes';
import { CITIES, cityAtPosition } from '../src/lib/cities';
const venue = (id: string, longitude: number | null = 10.75): Venue => ({
  id,
  name: id,
  address: 'Oslo',
  latitude: 59.91,
  longitude,
  offers: [],
});
const beer = (id: string, venueId: string): PlannedBeer => ({
  id,
  venueId,
  venue: venueId,
  beer: 'Pils',
  price: 80,
  ml: 500,
  done: false,
  note: '',
  condition: '',
  source: '',
  addedAt: '',
});
test('queue visits combine only consecutive bars, preserving returns and unmapped visits', () => {
  const visits = queueVisits(
    [beer('1', 'a'), beer('2', 'a'), beer('3', 'missing'), beer('4', 'b'), beer('5', 'a')],
    [venue('a'), venue('b', 10.76)],
  );
  assert.deepEqual(
    visits.map((v) => [v.venueId, v.beers.length, v.number]),
    [
      ['a', 2, 1],
      ['missing', 1, 2],
      ['b', 1, 3],
      ['a', 1, 4],
    ],
  );
  assert.equal(visits[1].latitude, null);
  assert.deepEqual(
    queueMarkers(visits).map((m) => m.visits.map((v) => v.number)),
    [[1, 4], [3]],
  );
  assert.deepEqual(
    queueRoutePoints(queueRouteKey(visits)).map((p) => p.id),
    ['a', 'b', 'a'],
  );
});
test('route identity changes only with mapped bar order or coordinates', () => {
  const plan = [beer('1', 'a'), beer('2', 'b')],
    venues = [venue('a'), venue('b', 10.76)];
  const key = queueRouteKey(queueVisits(plan, venues));
  assert.equal(
    queueRouteKey(
      queueVisits(
        plan.map((p) => ({ ...p, done: true, note: 'Changed' })),
        venues,
      ),
    ),
    key,
  );
  assert.notEqual(queueRouteKey(queueVisits([...plan].reverse(), venues)), key);
  assert.notEqual(queueRouteKey(queueVisits(plan, [venue('a'), venue('b', 10.77)])), key);
});
test('queue walking uses exact queue order without optimization and skips single/empty calls', async () => {
  const points = queueRoutePoints(
    queueRouteKey(
      queueVisits(
        [beer('1', 'b'), beer('2', 'a'), beer('3', 'b')],
        [venue('a'), venue('b', 10.76)],
      ),
    ),
  );
  const seen: string[][] = [];
  const client: WalkingClient = {
    matrix: async () => {
      throw new Error('Must not optimize');
    },
    walk: async (p) => {
      seen.push(p.map((x) => x.id));
      return { coordinates: p.map((x) => [x.longitude, x.latitude]), distance: 700, duration: 500 };
    },
  };
  assert.equal(await walkQueue([], client), undefined);
  assert.equal(await walkQueue(points.slice(0, 1), client), undefined);
  const result = await walkQueue(points, client);
  assert.deepEqual(seen, [['b', 'a', 'b']]);
  assert.equal(result?.duration, 500);
});

test('overlapping city rectangles preserve each venue’s published city through queue routing', async () => {
  const overlap = { latitude: 55.64, longitude: 13.17 };
  assert.equal(cityAtPosition(overlap)?.id, 'lund');
  const venues: Venue[] = [
    { ...venue('malmo-one'), city: 'malmo', ...CITIES.malmo.center },
    { ...venue('malmo-two'), city: 'malmo', ...overlap },
  ];
  const plan = [beer('one', 'malmo-one'), beer('two', 'malmo-two')];
  const visits = queueVisits(plan, venues);
  assert.deepEqual(
    visits.map(({ city }) => city),
    ['malmo', 'malmo'],
  );
  const points = queueRoutePoints(queueRouteKey(visits));
  assert.deepEqual(
    points.map(({ city }) => city),
    ['malmo', 'malmo'],
  );
  let requests = 0;
  const client: WalkingClient = {
    matrix: async () => {
      throw Error('unused');
    },
    walk: async (ordered) => {
      requests++;
      return {
        coordinates: ordered.map((point) => [point.longitude, point.latitude]),
        distance: 1000,
        duration: 700,
      };
    },
  };
  await walkQueue(points, client);
  assert.equal(requests, 1);
  const mixed = [
    { ...points[1], id: 'a', city: 'malmo' },
    { ...points[1], id: 'b', city: 'lund' },
  ];
  await assert.rejects(walkQueue(mixed, client), /different cities/);
  assert.equal(
    requests,
    1,
    'declared different cities cannot become one walk because their bounds overlap',
  );
  const reassigned = visits.map((visit) => ({ ...visit, city: 'lund' }));
  assert.notEqual(queueRouteKey(reassigned), queueRouteKey(visits));
  const invalid = queueVisits(
    plan,
    venues.map((place) => ({ ...place, city: 'oslo' })),
  );
  assert.ok(invalid.every((visit) => visit.latitude === null));
});
test('long queues retain chunk boundary visits, sum real routes and respect cancellation/failure', async () => {
  const points = Array.from({ length: 30 }, (_, i) => ({
      id: String(i),
      name: String(i),
      latitude: 59.91,
      longitude: 10.73 + i * 0.001,
    })),
    seen: string[][] = [];
  const client: WalkingClient = {
    matrix: async () => {
      throw new Error('unused');
    },
    walk: async (p) => {
      seen.push(p.map((x) => x.id));
      return {
        coordinates: p.map((x) => [x.longitude, x.latitude]),
        distance: p.length - 1,
        duration: (p.length - 1) * 2,
      };
    },
  };
  const result = await walkQueue(points, client);
  assert.equal(seen[0].length, 25);
  assert.equal(seen[1][0], '24');
  assert.equal(seen[1].at(-1), '29');
  assert.equal(result?.coordinates.length, 30);
  assert.equal(result?.distance, 29);
  assert.equal(result?.duration, 58);
  await assert.rejects(
    walkQueue(points, {
      ...client,
      walk: async () => {
        throw new Error('Offline');
      },
    }),
    /Offline/,
  );
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(walkQueue(points, client, controller.signal), /cancelled/);
});
