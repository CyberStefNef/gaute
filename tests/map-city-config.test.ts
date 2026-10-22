import test from 'node:test';
import assert from 'node:assert/strict';
import { BOOTSTRAP_CITIES } from '../src/lib/cities';
import { mapArchiveBounds, mapCities } from '../scripts/map-city-config';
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

test('published map bounds come from extracted headers and reject reused archives missing expanded coverage', () => {
  const expected = [13.00000004, 55.60000003, 13.01000005, 55.61000009];
  const bytes = new Uint8Array(127);
  bytes.set(new TextEncoder().encode('PMTiles'));
  bytes[7] = 3;
  const view = new DataView(bytes.buffer);
  for (const [i, value] of expected.entries())
    view.setInt32(102 + i * 4, Math.trunc(value * 10_000_000), true);
  const bounds = mapArchiveBounds(bytes, expected);
  assert.deepEqual(bounds, [13, 55.6, 13.01, 55.61]);
  assert.throws(() => mapArchiveBounds(bytes, [12, 55.6, 14, 55.61]), /does not cover/);
  assert.throws(() => mapArchiveBounds(new Uint8Array(127), expected), /PMTiles v3/);
});
