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
import { CITY_PLACES, cityPlaces, localPlaces } from '../src/lib/routes';

// Synthetic city metadata. Only the ids match the bundled landmarks; the boxes
// are small test boxes drawn around those landmarks, not catalogue data.
const bergen: City = {
  id: 'bergen',
  name: 'Bergen',
  localName: 'Bergen',
  country: 'Norway',
  countryCode: 'NO',
  currency: 'NOK',
  timeZone: 'Europe/Oslo',
  center: { latitude: 60.39, longitude: 5.33 },
  bounds: [5.3, 60.37, 5.36, 60.41],
};
const voss: City = {
  id: 'voss',
  name: 'Voss',
  localName: 'Voss',
  aliases: ['Vossevangen', 'Vossavangen'],
  country: 'Norway',
  countryCode: 'NO',
  currency: 'NOK',
  timeZone: 'Europe/Oslo',
  center: { latitude: 60.63, longitude: 6.41 },
  bounds: [6.39, 60.61, 6.43, 60.65],
};

function publish(t: test.TestContext, ...cities: City[]) {
  const previous = CITY_IDS.map((id) => CITIES[id]);
  t.after(() => installCatalogueCities({ cities: previous }));
  installCatalogueCities({
    cities: [...Object.values(BOOTSTRAP_CITIES), ...cities],
  });
}

test('Bergen and Voss landmarks stay inactive until the cities are published', () => {
  assert.equal(CITY_IDS.includes('bergen'), false);
  assert.equal(CITY_IDS.includes('voss'), false);
  const ids = localPlaces('Bergen', [], 'oslo').map((place) => place.id);
  assert.equal(ids.includes('bergen-stasjon'), false);
});

test('published Bergen and Voss use the landmarks as endpoints and search results', (t) => {
  publish(t, bergen, voss);
  for (const city of [bergen, voss]) {
    const places = cityPlaces(city.id);
    assert.deepEqual(
      places.map((place) => place.id),
      CITY_PLACES[city.id].map((place) => place.id),
    );
    assert.ok(places.every((place) => withinCity(place, city.id)));
  }
  assert.equal(localPlaces('Bergen', [], 'oslo')[0]?.id, 'bergen-stasjon');
  assert.equal(localPlaces('Voss', [], 'oslo')[0]?.id, 'voss-stasjon');
  assert.equal(localPlaces('Vossevangen', [], 'oslo')[0]?.id, 'voss-stasjon');
  assert.equal(localPlaces('Vossavangen', [], 'oslo')[0]?.id, 'voss-stasjon');
});

test('a published box that excludes a landmark falls back to a map point', (t) => {
  // Contains Voss stasjon (6.4106) but not Vangskyrkja (6.4169).
  publish(t, { ...voss, bounds: [6.39, 60.61, 6.414, 60.65] });
  const places = cityPlaces('voss');
  assert.deepEqual(
    places.map((place) => place.id),
    ['voss-stasjon', 'voss-map-point'],
  );
  assert.ok(places.every((place) => withinCity(place, 'voss')));
});
