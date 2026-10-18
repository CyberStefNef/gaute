import test from 'node:test';
import assert from 'node:assert/strict';
import { CITIES, CITY_IDS } from '../src/lib/cities';
import {
  cityAggregates,
  cityMapView,
  ipHintCity,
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

test('network hints only accept supported cities, never the nearest city in the same country', () => {
  for (const city of CITY_IDS) {
    const hint = {
      success: true,
      ...CITIES[city].center,
      country_code: { oslo: 'NO', gothenburg: 'SE', copenhagen: 'DK' }[city],
    };
    assert.equal(ipHintCity(hint), city);
    assert.equal(ipHintCity({ ...hint, success: false }), null);
    assert.equal(ipHintCity({ ...hint, country_code: 'US' }), null);
    assert.equal(ipHintCity({ ...hint, latitude: String(hint.latitude) }), null);
  }
  assert.equal(
    ipHintCity({ success: true, latitude: 59.33, longitude: 18.06, country_code: 'SE' }),
    null,
    'Stockholm must not become Gothenburg',
  );
  assert.equal(
    ipHintCity({ success: true, latitude: 51.5, longitude: -0.1, country_code: 'GB' }),
    null,
  );
  assert.equal(
    ipHintCity({ success: true, latitude: NaN, longitude: 11, country_code: 'SE' }),
    null,
  );
});

test('fresh permitted location outranks saved views and IP hints regardless of arrival order', () => {
  const saved = new MapStartupPriority();
  assert.equal(saved.accept('saved'), true);
  assert.equal(saved.accept('ip'), false);
  assert.equal(saved.accept('location'), true);
  assert.equal(saved.accept('saved'), false);
  const networkFirst = new MapStartupPriority();
  assert.equal(networkFirst.accept('ip'), true);
  assert.equal(networkFirst.accept('location'), true);
  assert.equal(networkFirst.accept('ip'), false);
  const locationFirst = new MapStartupPriority();
  assert.equal(locationFirst.accept('location'), true);
  assert.equal(locationFirst.accept('ip'), false);
});

test('manual map interaction, search or a deep link permanently cancels automatic recentering', () => {
  for (const initial of [null, 'saved', 'ip'] as const) {
    const choice = new MapStartupPriority();
    if (initial) choice.accept(initial);
    choice.interact();
    assert.equal(choice.interacted, true);
    for (const source of ['ip', 'location', 'saved'] as const)
      assert.equal(choice.accept(source), false);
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
