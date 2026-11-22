import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BOOTSTRAP_CITIES,
  CITIES,
  CITY_IDS,
  cityAtPosition,
  installCatalogueCities,
  withinCity,
  type City,
} from '../src/lib/cities';
import { distanceKm } from '../src/lib/domain';
import { CITY_PLACES, cityPlaces, localPlaces } from '../src/lib/routes';

// Mirrors the city metadata published in the server catalogue. Bergen and Voss
// are not bootstrap cities; clients learn them from the catalogue.
const bergen: City = {
  id: 'bergen',
  name: 'Bergen',
  localName: 'Bergen',
  country: 'Norway',
  countryCode: 'NO',
  currency: 'NOK',
  timeZone: 'Europe/Oslo',
  center: { latitude: 60.3928, longitude: 5.3239 },
  // Bergen municipality, OSM relation 404159 (Nominatim bounding box, rounded outward).
  bounds: [5.14, 60.17, 5.69, 60.54],
};
const voss: City = {
  id: 'voss',
  name: 'Voss',
  localName: 'Voss',
  aliases: ['Vossevangen'],
  country: 'Norway',
  countryCode: 'NO',
  currency: 'NOK',
  timeZone: 'Europe/Oslo',
  center: { latitude: 60.6289, longitude: 6.4135 },
  // Vossavangen with Bømoen and Skulestadmo; not the whole rural municipality.
  bounds: [6.25, 60.55, 6.65, 60.72],
};

test('Bergen and Voss landmarks lie inside their published bounds', (t) => {
  const previous = CITY_IDS.map((id) => CITIES[id]);
  t.after(() => installCatalogueCities({ cities: previous }));
  installCatalogueCities({ cities: [...Object.values(BOOTSTRAP_CITIES), bergen, voss] });
  for (const city of [bergen, voss]) {
    assert.equal(CITY_PLACES[city.id].length, 2);
    const places = cityPlaces(city.id);
    assert.deepEqual(
      places.map((place) => place.id),
      CITY_PLACES[city.id].map((place) => place.id),
    );
    assert.ok(places.every((place) => withinCity(place, city.id)));
    assert.ok(places.every((place) => cityAtPosition(place)?.id === city.id));
    assert.ok(distanceKm(places[0], places[1]) >= 0.03);
  }
  assert.equal(localPlaces('Bergen', [], 'oslo')[0]?.id, 'bergen-stasjon');
  assert.equal(localPlaces('Vossevangen', [], 'oslo')[0]?.id, 'voss-stasjon');
});

test('Bergen and Voss do not overlap each other or existing cities', () => {
  const overlaps = (a: City, b: City) =>
    a.bounds[0] < b.bounds[2] &&
    b.bounds[0] < a.bounds[2] &&
    a.bounds[1] < b.bounds[3] &&
    b.bounds[1] < a.bounds[3];
  const all = [...Object.values(BOOTSTRAP_CITIES), bergen, voss];
  for (const city of [bergen, voss])
    for (const other of all)
      if (other.id !== city.id)
        assert.equal(overlaps(city, other), false, city.id + '/' + other.id);
});

test('without published metadata the landmarks stay inactive', () => {
  assert.equal(Object.hasOwn(BOOTSTRAP_CITIES, 'bergen'), false);
  assert.equal(Object.hasOwn(BOOTSTRAP_CITIES, 'voss'), false);
});
