import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BOOTSTRAP_CITIES,
  CITIES,
  CITY_IDS,
  installCatalogueCities,
  withinCity,
  type City,
} from '../src/lib/cities';
import { clientCatalogue } from '../src/lib/client-catalogue';
import { distanceKm, type Catalogue, type Venue } from '../src/lib/domain';
import {
  cityPlaces,
  CITY_PLACES,
  cityForRoutePlace,
  localPlaces,
  selectRouteEndpoint,
  corridorStops,
  planBeerRoute,
} from '../src/lib/routes';
import { searchVenues } from '../src/lib/venue-search';

const futureCity: City = {
  id: 'future-test-city',
  name: 'Future Test City',
  localName: 'Framtidsstad',
  aliases: ['Futureville'],
  country: 'Sweden',
  countryCode: 'SE',
  currency: 'SEK',
  timeZone: 'Europe/Stockholm',
  center: { latitude: 59.3, longitude: 18.1 },
  bounds: [18, 59.2, 18.2, 59.4],
};
const venue: Venue = {
  id: futureCity.id + '-pub',
  city: futureCity.id,
  name: 'Test Pub',
  address: 'Example Street',
  ...futureCity.center,
  offers: [],
};
const packet: Catalogue = {
  fetchedAt: '2026-10-22',
  source: 'Synthetic regression fixture',
  cities: [...Object.values(BOOTSTRAP_CITIES), futureCity],
  venues: [venue],
};

test('a server city without bundled landmarks supports search and route endpoints', (t) => {
  const previous = CITY_IDS.map((id) => CITIES[id]);
  t.after(() => installCatalogueCities({ cities: previous }));
  const catalogue = clientCatalogue(packet);
  installCatalogueCities(catalogue);
  assert.equal(CITY_PLACES[futureCity.id], undefined);
  const places = cityPlaces(futureCity.id);
  assert.equal(places.length, 2);
  assert.ok(places.every((place) => withinCity(place, futureCity.id)));
  assert.ok(distanceKm(places[0], places[1]) >= 0.03);
  assert.ok(
    localPlaces('Test Pub', catalogue.venues, futureCity.id).some((p) => p.name === venue.name),
  );
  assert.equal(
    searchVenues(catalogue.venues, {
      query: 'Futureville',
      date: new Date('2026-10-22T12:00:00Z'),
    })[0]?.venue.city,
    futureCity.id,
  );
  const endpoints = selectRouteEndpoint(
    CITY_PLACES.oslo[0],
    CITY_PLACES.oslo[1],
    'start',
    places[0],
  );
  assert.ok(withinCity(endpoints.start, futureCity.id));
  assert.ok(withinCity(endpoints.end, futureCity.id));
  assert.ok(distanceKm(endpoints.start, endpoints.end) >= 0.03);
});

test('published route assignments survive overlapping city centres and corridor selection', async (t) => {
  const previous = CITY_IDS.map((id) => CITIES[id]);
  t.after(() => installCatalogueCities({ cities: previous }));
  const nearer = {
    ...futureCity,
    id: 'overlapping-city',
    center: { latitude: 59.3, longitude: 18.11 },
  };
  installCatalogueCities({ cities: [futureCity, nearer] });
  const start = {
    id: 'start',
    name: 'Start',
    city: futureCity.id,
    latitude: 59.3,
    longitude: 18.11,
  };
  const end = { ...start, id: 'end', longitude: 18.12 };
  assert.equal(cityForRoutePlace(start)?.id, futureCity.id);
  assert.equal(cityForRoutePlace({ ...start, city: 'retired-city' }), undefined);
  assert.equal(
    selectRouteEndpoint(start, { ...end, city: nearer.id }, 'start', start).end.city,
    futureCity.id,
  );
  const pub = {
    ...venue,
    longitude: 18.115,
    offers: [
      {
        id: 'pils',
        beer: 'Pils',
        price: 50,
        ml: 500,
        currency: 'SEK' as const,
        checkedAt: '2026-10-22',
        source: 'https://example.org',
        sourceKind: 'menu' as const,
        condition: 'Regular menu price',
      },
    ],
  };
  const walk = {
    coordinates: [
      [18.11, 59.3],
      [18.12, 59.3],
    ] as [number, number][],
    distance: 600,
    duration: 500,
  };
  assert.equal(
    corridorStops([pub], walk, new Date(), 0, false, undefined, futureCity.id).length,
    1,
  );
  const result = await planBeerRoute(
    { start, end, venues: [pub], stopCount: 1, maxExtraMinutes: 10 },
    {
      walk: async () => walk,
      matrix: async () => ({
        durations: [
          [0, 200, 500],
          [200, 0, 200],
          [500, 200, 0],
        ],
        distances: [
          [0, 300, 600],
          [300, 0, 300],
          [600, 300, 0],
        ],
      }),
    },
  );
  assert.equal(result.stops[0]?.venue.city, futureCity.id);
});
