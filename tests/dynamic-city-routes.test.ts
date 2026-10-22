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
import { cityPlaces, CITY_PLACES, localPlaces, selectRouteEndpoint } from '../src/lib/routes';
import { searchVenues } from '../src/lib/venue-search';
import { validSwedishAlcoholLicences } from '../src/lib/swedish-alcohol-licences';

const futureCity: City = {
  id: 'future-test-city',
  name: 'Future Test City',
  localName: 'Framtidsstad',
  aliases: ['Futureville'],
  country: 'Sweden',
  countryCode: 'SE',
  municipalityCode: '0180',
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
  swedishAlcoholLicences: [
    {
      id: '1234',
      source: 'https://municipal.example.se/permits/1234',
      registeredName: 'Test Pub',
      registeredAddress: 'Example Street',
      municipalityCode: '0180',
      checkedAt: '2026-10-22',
      permitType: 'permanent',
      audience: 'public',
      scope: 'venue',
      matchBasis: 'name-and-address',
    },
  ],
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

test('future Swedish licence references use server municipality metadata', () => {
  assert.equal(validSwedishAlcoholLicences(venue.swedishAlcoholLicences), true);
  assert.equal(
    clientCatalogue(packet).venues[0].swedishAlcoholLicences?.[0].municipalityCode,
    '0180',
  );
  assert.throws(
    () =>
      clientCatalogue({
        ...packet,
        cities: packet.cities!.map((city) => ({
          ...city,
          ...(city.id === futureCity.id ? { municipalityCode: '0199' } : {}),
        })),
      }),
    /Invalid catalogue venue/,
  );
  assert.equal(
    validSwedishAlcoholLicences([
      { ...venue.swedishAlcoholLicences![0], source: 'javascript:alert(1)' },
    ]),
    false,
  );
});
