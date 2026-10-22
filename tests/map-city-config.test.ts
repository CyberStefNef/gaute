import test from 'node:test';
import assert from 'node:assert/strict';
import { BOOTSTRAP_CITIES } from '../src/lib/cities';
import { mapCities } from '../scripts/map-city-config';
import { supportedMapBounds } from '../src/lib/map-startup';

test('map preparation uses server catalogue metadata rather than the bundled six city definitions', () => {
  const city = {
    ...BOOTSTRAP_CITIES.oslo,
    id: 'server-city-7',
    name: 'Published City',
    localName: 'Published City',
    center: { latitude: 63.4, longitude: 20.2 },
    bounds: [20, 63.2, 20.5, 63.6],
  };
  const cities = mapCities({ cities: [city], venues: [] });
  assert.deepEqual(
    cities.map(({ id }) => id),
    ['server-city-7'],
  );
  assert.deepEqual(supportedMapBounds(cities), city.bounds);
  assert.deepEqual(mapCities([city]), cities);
  assert.throws(() => mapCities({ venues: [] }), /requires published city metadata/);
  assert.throws(() => mapCities({ cities: [{ ...city, id: '../escape' }] }));
});
