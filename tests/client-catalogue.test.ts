import test from 'node:test';
import assert from 'node:assert/strict';
import { clientCatalogue, emptyCatalogue } from '../src/lib/client-catalogue';
import { syntheticCatalogue } from './fixtures/catalogue';
import type { Catalogue, Venue } from '../src/lib/domain';

const venue: Venue = {
  id: 'server-bar',
  name: 'Server Bar',
  address: 'Oslo',
  latitude: 59.91,
  longitude: 10.75,
  offers: [
    {
      id: 'lager',
      beer: 'Lager',
      price: 80,
      ml: 500,
      checkedAt: '2026-10-17',
      condition: 'Regular price',
      sourceKind: 'menu',
      source: 'https://example.com/menu',
    },
  ],
};
const response = (venues: Venue[]): Catalogue => ({
  fetchedAt: '2026-10-17T12:00:00Z',
  source: 'Server catalogue',
  venues,
});

test('fresh installs start without embedded venues; downloaded catalogues work offline', () => {
  assert.deepEqual(emptyCatalogue.venues, []);
  const downloaded = clientCatalogue(response([venue]));
  const restored = clientCatalogue(JSON.parse(JSON.stringify(downloaded)));
  assert.deepEqual(restored, downloaded);
  assert.equal(restored.venues[0].offers[0].currency, 'NOK');
});

test('server corrections and removals replace the cache without resurrecting bundled venues', () => {
  const first = clientCatalogue(response([venue]));
  const correction = {
    ...venue,
    name: 'Corrected name',
    offers: [{ ...venue.offers[0], price: 75, checkedAt: '2025-01-01' }],
  };
  const second = clientCatalogue(response([correction]));
  assert.equal(second.venues.length, 1);
  assert.equal(second.venues[0].name, 'Corrected name');
  assert.equal(second.venues[0].offers[0].price, 75);
  assert.equal(
    first.venues[0].offers[0].price,
    80,
    'Normalization cannot mutate the previous offline cache',
  );
  assert.deepEqual(clientCatalogue(response([])).venues, []);
});

test('the synthetic catalogue passes client validation without losing venues or offers', () => {
  const catalogue = clientCatalogue(syntheticCatalogue);
  assert.equal(catalogue.venues.length, syntheticCatalogue.venues.length);
  assert.equal(
    catalogue.venues.reduce((sum, v) => sum + v.offers.length, 0),
    syntheticCatalogue.venues.reduce((sum, v) => sum + v.offers.length, 0),
  );
});

test('malformed remote data is rejected before reaching the search or native map', () => {
  for (const value of [
    null,
    {},
    { ...response([]), fetchedAt: 'invalid' },
    response([venue, venue]),
    response([{ ...venue, offers: [null as never] }]),
    response([{ ...venue, latitude: Infinity }]),
    response([{ ...venue, longitude: 181 }]),
    response([{ ...venue, aliases: {} as never }]),
    response([{ ...venue, offers: [{ ...venue.offers[0], condition: null as never }] }]),
    response([{ ...venue, offers: [{ ...venue.offers[0], price: NaN }] }]),
  ]) {
    assert.throws(() => clientCatalogue(value), /Invalid catalogue/);
  }
});
