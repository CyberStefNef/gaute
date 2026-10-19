import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CITY_PLACES,
  corridorStops,
  localPlaces,
  planBeerRoute,
  searchCityPlaces,
  searchPlaces,
  selectRouteEndpoint,
  type WalkingClient,
} from '../src/lib/routes';
import { isRoutePlan } from '../src/lib/route-sharing';
import { queueVisits, queueRouteKey, queueRoutePoints, walkQueue } from '../src/lib/queue-route';
import { CITIES, type CityId } from '../src/lib/cities';
import type { PlannedBeer, Venue } from '../src/lib/domain';

const venue = (city: CityId): Venue => ({
  id: city + '-test',
  city,
  name: 'A bar',
  address: CITIES[city].name,
  ...CITIES[city].center,
  offers: [
    {
      id: city + '-beer',
      beer: 'Pils',
      price: 59,
      ml: 500,
      condition: 'Regular menu price',
      checkedAt: '2026-10-17',
      sourceKind: 'menu',
      source: 'https://example.org/menu',
      currency: CITIES[city].currency,
    },
  ],
});
const beer = (city: CityId): PlannedBeer => ({
  id: city + '-planned',
  venueId: city + '-test',
  venue: 'A bar',
  beer: 'Pils',
  price: 59,
  ml: 500,
  done: false,
  note: '',
  condition: 'Regular menu price',
  addedAt: '2026-10-17',
  city,
  currency: CITIES[city].currency,
});

for (const city of ['gothenburg', 'copenhagen', 'alesund'] as const) {
  test(city + ' supports local route choices, priced stops, and saved routes', async () => {
    const start = CITY_PLACES[city][0],
      end = CITY_PLACES[city][1],
      v = venue(city);
    const walk = {
      distance: 1600,
      duration: 1200,
      coordinates: [
        [start.longitude, start.latitude],
        [v.longitude!, v.latitude!],
        [end.longitude, end.latitude],
      ] as [number, number][],
    };
    const client: WalkingClient = {
      walk: async () => walk,
      matrix: async () => ({
        durations: [
          [0, 400, 1200],
          [400, 0, 400],
          [1200, 400, 0],
        ],
        distances: [
          [0, 600, 1600],
          [600, 0, 600],
          [1600, 600, 0],
        ],
      }),
    };
    const result = await planBeerRoute(
      { start, end, venues: [v, venue('oslo')], stopCount: 1, maxExtraMinutes: 10 },
      client,
    );
    assert.equal(result.stops[0]?.venue.id, v.id);
    assert.equal(isRoutePlan(result), true);
    assert.equal(corridorStops([v, venue('oslo')], walk, new Date(), 600).length, 1);
    assert.ok(localPlaces('', [v, venue('oslo')], city).every((place) => place.name !== 'Oslo S'));
    assert.equal(isRoutePlan({ ...result, end: CITY_PLACES.oslo[0] }), false);
    assert.equal(
      isRoutePlan({ ...result, stops: [{ venue: venue('oslo'), offer: v.offers[0] }] }),
      false,
    );
    assert.equal(
      isRoutePlan({
        ...result,
        walk: { ...walk, coordinates: [...walk.coordinates, [10.75, 59.91]] },
      }),
      false,
    );
  });
}

test('route places accept ASCII spellings of Scandinavian names', () => {
  assert.equal(localPlaces('Goteborg', [], 'gothenburg')[0]?.id, 'goteborg-central');
  assert.equal(localPlaces('Kobenhavn', [], 'copenhagen')[0]?.id, 'kobenhavn-h');
  assert.equal(localPlaces('Norreport', [], 'copenhagen')[0]?.id, 'norreport');
  for (const query of ['Ålesund', 'Aalesund', 'Alesund'])
    assert.equal(localPlaces(query, [], 'oslo')[0]?.id, 'alesund-radhusbrygga');
});

test('cross-city plans and queue walks are rejected before making routing requests', async () => {
  let requests = 0;
  const client: WalkingClient = {
    walk: async () => {
      requests++;
      throw new Error('Must not request');
    },
    matrix: async () => {
      requests++;
      throw new Error('Must not request');
    },
  };
  await assert.rejects(
    planBeerRoute(
      {
        start: CITY_PLACES.gothenburg[0],
        end: CITY_PLACES.copenhagen[0],
        venues: [],
        stopCount: 1,
        maxExtraMinutes: 10,
      },
      client,
    ),
    /same supported city/,
  );
  const visits = queueVisits(
    [beer('oslo'), beer('gothenburg'), beer('copenhagen')],
    [venue('oslo'), venue('gothenburg'), venue('copenhagen')],
  );
  assert.ok(visits.every((visit) => visit.latitude !== null));
  await assert.rejects(
    walkQueue(queueRoutePoints(queueRouteKey(visits)), client),
    /different cities/,
  );
  assert.equal(requests, 0);
});

test('place search sends city bounds and discards results from other cities', async (t) => {
  const seen: URL[] = [];
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
    seen.push(new URL(String(input)));
    return Response.json({
      features: [
        {
          geometry: { coordinates: [12.57, 55.68] },
          properties: { name: 'Copenhagen result', osm_id: 1, osm_type: 'N' },
        },
        {
          geometry: { coordinates: [10.75, 59.91] },
          properties: { name: 'Oslo result', osm_id: 2, osm_type: 'N' },
        },
      ],
    });
  });
  const result = await searchCityPlaces('city-specific-test', 'copenhagen');
  assert.equal(seen[0].searchParams.get('bbox'), CITIES.copenhagen.bounds.join(','));
  assert.equal(result.length, 1);
  assert.equal(result[0].name, 'Copenhagen result');
});

test('typed route choices find published venues and landmarks outside the map context', () => {
  const venues = [venue('oslo'), venue('gothenburg'), venue('copenhagen')];
  assert.equal(localPlaces('Norreport', venues, 'oslo')[0]?.id, 'norreport');
  assert.equal(localPlaces('A bar Copenhagen', venues, 'oslo')[0]?.id, 'venue-copenhagen-test');
  assert.ok(localPlaces('Kopenhagen', venues, 'gothenburg').every((place) => place.latitude < 56));
});

test('changing route city preserves the chosen endpoint and resets the opposite endpoint locally', () => {
  const [osloStart, osloEnd] = CITY_PLACES.oslo;
  const chosenStart = CITY_PLACES.copenhagen[1];
  const next = selectRouteEndpoint(osloStart, osloEnd, 'start', chosenStart);
  assert.equal(next.start, chosenStart);
  assert.equal(next.end.id, 'kobenhavn-h');
  const chosenEnd = CITY_PLACES.gothenburg[1];
  const changed = selectRouteEndpoint(next.start, next.end, 'end', chosenEnd);
  assert.equal(changed.end, chosenEnd);
  assert.equal(changed.start.id, 'goteborg-central');
  const sameCity = selectRouteEndpoint(
    changed.start,
    changed.end,
    'start',
    CITY_PLACES.gothenburg[2],
  );
  assert.equal(sameCity.end, chosenEnd);
  assert.throws(
    () =>
      selectRouteEndpoint(osloStart, osloEnd, 'start', {
        id: 'outside',
        name: 'Outside',
        latitude: 0,
        longitude: 0,
      }),
    /city with published venues/,
  );
});

test('global route search allows another published city and excludes unsupported places', async (t) => {
  const seen: URL[] = [];
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
    seen.push(new URL(String(input)));
    return Response.json({
      features: [
        {
          geometry: { coordinates: [12.57, 55.68] },
          properties: { name: 'Nørreport', osm_id: 3, osm_type: 'N' },
        },
        {
          geometry: { coordinates: [-0.12, 51.5] },
          properties: { name: 'London', osm_id: 4, osm_type: 'N' },
        },
      ],
    });
  });
  const places = await searchPlaces('Norreport-global-test', 'oslo');
  assert.equal(seen[0].searchParams.has('bbox'), false);
  assert.equal(places[0].name, 'Nørreport');
  assert.equal(places.length, 1);
});
