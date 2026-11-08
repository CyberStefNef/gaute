import assert from 'node:assert/strict';
import test from 'node:test';
import { syntheticCatalogue } from './fixtures/catalogue';
import { clientCatalogue } from '../src/lib/client-catalogue';
import { CITIES, cityAtPosition, cityForVenue, withinCity } from '../src/lib/cities';
import { localPlaces, CITY_PLACES } from '../src/lib/routes';
import { cityAggregates } from '../src/lib/map-startup';
import { searchVenues } from '../src/lib/venue-search';
import { cheapest, eligible, type Venue } from '../src/lib/domain';

test('Lund and Malmö retain their currency and routes after download', () => {
  const restored = clientCatalogue(JSON.parse(JSON.stringify(syntheticCatalogue)));
  for (const city of ['lund', 'malmo'] as const) {
    assert.equal(CITIES[city].currency, 'SEK');
    assert.equal(CITIES[city].timeZone, 'Europe/Stockholm');
    assert.equal(cityAtPosition(CITIES[city].center)?.id, city);
    const venues = restored.venues.filter((venue) => cityForVenue(venue).id === city);
    assert.ok(venues.length > 100, city);
    for (const venue of venues) {
      if (venue.latitude !== null && venue.longitude !== null) {
        assert.ok(
          withinCity({ latitude: venue.latitude, longitude: venue.longitude }, city),
          venue.id,
        );
      }
      assert.ok(venue.offers.every((offer) => offer.currency === 'SEK'));
    }
    assert.ok(localPlaces(CITIES[city].name, restored.venues, 'oslo').length);
    assert.equal(CITY_PLACES[city][0].id, city + '-central');
  }
  const date = new Date('2026-10-21T18:00:00Z');
  for (const query of ['Malmö', 'Malmo', 'Malmoe']) {
    assert.ok(
      searchVenues(restored.venues, { query, date }).every((row) => row.venue.city === 'malmo'),
    );
  }
});

test('overlapping Skåne bounds preserve venue ownership and choose the nearby city for GPS', () => {
  const overlap = { latitude: 55.6, longitude: 13.12 };
  assert.equal(withinCity(overlap, 'lund'), true);
  assert.equal(withinCity(overlap, 'malmo'), true);
  assert.equal(cityAtPosition(overlap)?.id, 'malmo');
  const venue = (city: 'lund' | 'malmo'): Venue => ({
    id: city + '-overlap',
    city,
    name: city,
    address: 'Test',
    ...overlap,
    offers: [],
  });
  assert.deepEqual(cityAggregates([venue('lund'), venue('malmo')]), [
    { city: 'lund', count: 1 },
    { city: 'malmo', count: 1 },
  ]);
  assert.deepEqual(cityAggregates([{ ...venue('lund'), latitude: 40, longitude: 10 }]), []);
});

const example = (city: 'lund' | 'malmo'): Venue =>
  structuredClone(
    syntheticCatalogue.venues.find((venue) => venue.city === city && venue.offers.length)!,
  );

test('branch prices and unsized observations remain separate after download', () => {
  const left = example('lund'),
    right = example('malmo');
  left.offers[0].price = 73;
  right.offers[0].price = 83;
  left.offers[0].ml = 330;
  const unsized = {
    ...left.offers[0],
    id: 'unsized-example',
    source: 'https://example.invalid/menu',
  };
  const { ml: _ml, ...quote } = unsized;
  right.unsizedPrices = [quote];
  const result = clientCatalogue({ ...syntheticCatalogue, venues: [left, right] });
  assert.equal(result.venues[0].offers[0].price, 73);
  assert.equal(result.venues[1].offers[0].price, 83);
  assert.equal(result.venues[0].offers[0].ml, 330);
  assert.equal(result.venues[1].unsizedPrices?.length, 1);
});
test('uncertain days and component-restricted quotes never become ordinary public prices', () => {
  const venue = example('malmo');
  venue.offers = ['After work, service days are not published', 'Only with restaurant meal'].map(
    (condition, index) => ({ ...venue.offers[0], id: `uncertain-${index}`, condition }),
  );
  const restored = clientCatalogue({ ...syntheticCatalogue, venues: [venue] }).venues[0];
  for (const offer of restored.offers)
    for (const date of ['2026-10-21T15:30Z', '2026-10-24T15:30Z'])
      assert.equal(eligible(offer, new Date(date)), false);
});
test('weekly service windows, restricted admission and closure survive remote catalogue validation', () => {
  const venue = example('malmo');
  venue.offers = [
    { ...venue.offers[0], id: 'mon-thu', condition: 'Monday-Thursday 16-20' },
    { ...venue.offers[0], id: 'thu-sat', condition: 'Thursday-Saturday 16-20' },
  ];
  const restored = clientCatalogue({ ...syntheticCatalogue, venues: [venue] }).venues[0];
  assert.equal(eligible(restored.offers[0], new Date('2026-10-21T17:30Z')), true);
  assert.equal(eligible(restored.offers[0], new Date('2026-10-23T17:30Z')), false);
  assert.equal(eligible(restored.offers[1], new Date('2026-10-23T17:30Z')), true);
  assert.equal(eligible(restored.offers[1], new Date('2026-10-25T17:30Z')), false);
  const restricted = {
    ...venue,
    access: {
      type: 'event-admission' as const,
      source: 'https://example.invalid/access',
      checkedAt: '2026-10-21',
      notes: 'Ticket required',
    },
  };
  assert.equal(cheapest(restricted, new Date('2026-10-21T17:30Z'), true), undefined);
  const closed = {
    ...venue,
    availability: {
      status: 'temporarily-closed' as const,
      source: 'https://example.invalid/closure',
      checkedAt: '2026-10-21',
    },
  };
  assert.equal(
    clientCatalogue({ ...syntheticCatalogue, venues: [closed] }).venues[0].availability?.status,
    'temporarily-closed',
  );
});
