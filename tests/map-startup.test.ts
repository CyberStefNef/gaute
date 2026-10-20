import test from 'node:test';
import assert from 'node:assert/strict';
import { CITIES, CITY_IDS } from '../src/lib/cities';
import {
  cityAggregates,
  cityMapView,
  MapStartupPriority,
  rememberedMapView,
  savedMapView,
  SUPPORTED_MAP_BOUNDS,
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
  const [west, south, east, north] = SUPPORTED_MAP_BOUNDS;
  for (const city of Object.values(CITIES)) {
    assert.ok(city.center.longitude > west && city.center.longitude < east);
    assert.ok(city.center.latitude > south && city.center.latitude < north);
  }
});
