import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BOOTSTRAP_CITIES,
  CITIES,
  CITY_IDS,
  installCatalogueCities,
  type City,
} from '../src/lib/cities';
import {
  cityAggregates,
  cityNavigationMarkers,
  cityFromMapFeatures,
  cityMapView,
  MapStartupPriority,
  locationMapFocus,
  rememberedMapView,
  savedMapView,
  supportedMapBounds,
} from '../src/lib/map-startup';
import type { Venue } from '../src/lib/domain';

test('fresh installs have no forced city; returning users retain their exact map view or legacy city', () => {
  assert.equal(rememberedMapView(null, null), null);
  assert.equal(rememberedMapView({}, 'unknown'), null);
  assert.deepEqual(rememberedMapView(null, 'gothenburg'), cityMapView('gothenburg'));
  const view = { latitude: 57.69, longitude: 11.95, zoom: 15.25 };
  assert.deepEqual(rememberedMapView(view, 'oslo'), view);
  for (const invalid of [
    null,
    {},
    { ...view, latitude: 90 },
    { ...view, longitude: Infinity },
    { ...view, zoom: '12' },
    { ...view, zoom: 100 },
  ])
    assert.equal(savedMapView(invalid), null);
});

test('outside-coverage GPS and saved views cannot strand the map on missing tiles', () => {
  for (const position of [
    { latitude: 59.3293, longitude: 18.0686 }, // Stockholm
    { latitude: 37.422, longitude: -122.084 }, // emulator default
    { latitude: 0, longitude: 0 },
  ]) {
    assert.equal(locationMapFocus(position), null);
    assert.equal(savedMapView({ ...position, zoom: 14 }), null);
    assert.deepEqual(rememberedMapView({ ...position, zoom: 14 }, 'malmo'), cityMapView('malmo'));
    assert.equal(rememberedMapView({ ...position, zoom: 14 }, null), null);
  }
  for (const city of Object.values(CITIES))
    assert.deepEqual(locationMapFocus(city.center), { ...city.center, zoom: 14 });
  const overview = { latitude: 59, longitude: 10, zoom: 6 };
  assert.deepEqual(savedMapView(overview), overview);
});

test('permitted location outranks the saved view before manual interaction', () => {
  const choice = new MapStartupPriority();
  assert.equal(choice.accept('saved'), true);
  assert.equal(choice.accept('location'), true);
  assert.equal(choice.accept('saved'), false);
});

test('manual map interaction, search or a deep link permanently cancels automatic recentering', () => {
  for (const initial of [null, 'saved'] as const) {
    const choice = new MapStartupPriority();
    if (initial) choice.accept(initial);
    choice.interact();
    assert.equal(choice.interacted, true);
    for (const source of ['location', 'saved'] as const) assert.equal(choice.accept(source), false);
  }
});

test('city aggregates count distinct mapped places and preserve active result filtering', () => {
  const venue = (id: string, city: (typeof CITY_IDS)[number]): Venue => ({
    id,
    city,
    name: id,
    address: '',
    ...CITIES[city].center,
    offers: [],
  });
  const oslo = venue('one', 'oslo'),
    gothenburg = venue('two', 'gothenburg');
  assert.deepEqual(
    cityAggregates([oslo, oslo, gothenburg, { ...oslo, id: 'unmapped', latitude: null }]),
    [
      { city: 'oslo', count: 1 },
      { city: 'gothenburg', count: 1 },
    ],
  );
  assert.deepEqual(cityAggregates([gothenburg]), [{ city: 'gothenburg', count: 1 }]);
  const [west, south, east, north] = supportedMapBounds();
  for (const city of Object.values(CITIES)) {
    assert.ok(city.center.longitude > west && city.center.longitude < east);
    assert.ok(city.center.latitude > south && city.center.latitude < north);
  }
});

test('every supported city remains navigable while prices load or filters match no venues', () => {
  assert.deepEqual(
    cityNavigationMarkers([]),
    CITY_IDS.map((city) => ({ city, count: 0 })),
  );
});

test('city label taps require a supported locality name at its actual destination', () => {
  const feature = (name: string, city = 'gothenburg'): GeoJSON.Feature => ({
    type: 'Feature',
    properties: { kind: 'locality', name },
    geometry: {
      type: 'Point',
      coordinates: [CITIES[city].center.longitude, CITIES[city].center.latitude],
    },
  });
  for (const name of ['Göteborg', 'Gothenburg', ' GÖTEBORG '])
    assert.equal(cityFromMapFeatures([feature(name)]), 'gothenburg');
  assert.equal(cityFromMapFeatures([feature('Kopenhagen', 'copenhagen')]), 'copenhagen');
  const translated = feature('Gøteborg');
  translated.properties!['name:en'] = 'Gothenburg';
  assert.equal(cityFromMapFeatures([translated]), 'gothenburg');
  assert.equal(cityFromMapFeatures([feature('Göteborg', 'oslo')]), undefined);
  assert.equal(cityFromMapFeatures([feature('Unknown')]), undefined);
  assert.equal(
    cityFromMapFeatures([
      { ...feature('Göteborg'), properties: { kind: 'neighbourhood', name: 'Göteborg' } },
    ]),
    undefined,
  );
  assert.equal(
    cityFromMapFeatures([
      { ...feature('Göteborg'), geometry: { type: 'LineString', coordinates: [] } },
    ]),
    undefined,
  );
});

test('server-published cities expand coverage, aggregates and remembered map views without a code update', () => {
  const city: City = {
    ...BOOTSTRAP_CITIES.oslo,
    id: 'server-city-7',
    name: 'Server City',
    localName: 'Server City',
    center: { latitude: 63.4, longitude: 20.2 },
    bounds: [20, 63.2, 20.5, 63.6],
  };
  const previous = Object.values(CITIES);
  try {
    installCatalogueCities({ cities: [...previous, city] });
    const venue: Venue = {
      id: city.id + '-venue',
      city: city.id,
      name: 'Published venue',
      address: '',
      ...city.center,
      offers: [],
    };
    assert.deepEqual(cityAggregates([venue]), [{ city: city.id, count: 1 }]);
    assert.deepEqual(cityMapView(city.id), { ...city.center, zoom: 12 });
    assert.deepEqual(locationMapFocus(city.center), { ...city.center, zoom: 14 });
    const view = { ...city.center, zoom: 14 };
    assert.deepEqual(rememberedMapView(view, city.id), view);
    assert.deepEqual(savedMapView({ ...city.center, zoom: 6 }), { ...city.center, zoom: 6 });
    assert.deepEqual(supportedMapBounds().slice(2), [20.5, 63.6]);
  } finally {
    installCatalogueCities({ cities: previous });
  }
  assert.equal(locationMapFocus(city.center), null);
});
