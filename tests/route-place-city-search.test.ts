import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BOOTSTRAP_CITIES,
  CITIES,
  CITY_IDS,
  installCatalogueCities,
  type City,
} from '../src/lib/cities';
import { localPlaces, cityForRoutePlace } from '../src/lib/routes';
import type { Venue } from '../src/lib/domain';

// These Malmö addresses/names contain "lund" even though the destination is
// Lund. All four used to consume the picker's four visible suggestions.
const malmoVenues: Venue[] = [
  {
    id: 'malmo-annelundsgarden',
    city: 'malmo',
    name: 'Annelundsgården',
    address: 'Annelundsgatan 62 214 50 Malmö',
    latitude: 55.5876846,
    longitude: 13.0283426,
    offers: [],
  },
  {
    id: 'malmo-bouchon',
    city: 'malmo',
    name: 'Bouchon, Restaurang',
    address: 'Andréelundsvägen 5 211 52 Malmö',
    latitude: 55.5981525,
    longitude: 13.0088792,
    offers: [],
  },
  {
    id: 'malmo-ennsar',
    city: 'malmo',
    name: 'Ennsar Restaurang',
    address: 'Lundavägen 42B 212 19 Malmö',
    latitude: 55.6100109,
    longitude: 13.0328858,
    offers: [],
  },
  {
    id: 'malmo-kina-floden',
    city: 'malmo',
    name: 'Kina Floden',
    address: 'Lundavägen 65 212 24 Malmö',
    latitude: 55.6145199,
    longitude: 13.0429506,
    offers: [],
  },
];
const lundVenue: Venue = {
  id: 'lund-central-pub',
  city: 'lund',
  name: 'Central pub',
  address: 'Kyrkogatan 1 Lund',
  ...BOOTSTRAP_CITIES.lund.center,
  offers: [],
};

test('an exact destination query shows Lund places before Malmö substring matches in the four-choice picker', () => {
  for (const query of ['Lund', ' LUND ', 'lund']) {
    const choices = localPlaces(query, [...malmoVenues, lundVenue], 'malmo').slice(0, 4);
    assert.equal(choices.length, 3);
    assert.ok(choices.every((place) => place.city === 'lund'));
    assert.ok(choices.every((place) => cityForRoutePlace(place)?.id === 'lund'));
    assert.ok(choices.some((place) => place.id === 'venue-' + lundVenue.id));
  }
});

test('ordinary local venue and partial street searches retain their Malmö results and city assignments', () => {
  assert.equal(localPlaces('Kina', malmoVenues, 'malmo')[0]?.id, 'venue-malmo-kina-floden');
  const partial = localPlaces('Lunda', malmoVenues, 'malmo');
  assert.deepEqual(
    partial.map((place) => place.id),
    ['venue-malmo-ennsar', 'venue-malmo-kina-floden'],
  );
  assert.ok(partial.every((place) => place.city === 'malmo'));
});

test('an exact server-published city name, local name or alias selects its destinations without an app list change', (t) => {
  const previous = CITY_IDS.map((id) => CITIES[id]);
  t.after(() => installCatalogueCities({ cities: previous }));
  const future: City = {
    ...BOOTSTRAP_CITIES.lund,
    id: 'route-search-future',
    name: 'New Harbor',
    localName: 'Nyhamn',
    aliases: ['NewHarbour'],
    center: { latitude: 60, longitude: 17 },
    bounds: [16.9, 59.9, 17.1, 60.1],
  };
  installCatalogueCities({ cities: [...Object.values(BOOTSTRAP_CITIES), future] });
  const venue: Venue = {
    id: future.id + '-pub',
    city: future.id,
    name: 'Harbor pub',
    address: 'Main Street',
    ...future.center,
    offers: [],
  };
  const misleading = malmoVenues.map((place) => ({
    ...place,
    address: 'New Harbor / Nyhamn / NewHarbour street, Malmö',
  }));
  for (const query of ['New Harbor', 'nyhamn', 'NEWHARBOUR']) {
    const choices = localPlaces(query, [...misleading, venue], 'malmo').slice(0, 4);
    assert.equal(choices.length, 3);
    assert.ok(choices.every((place) => place.city === future.id));
    assert.ok(choices.some((place) => place.id === 'venue-' + venue.id));
  }
});
