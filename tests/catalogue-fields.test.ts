import test from 'node:test';
import assert from 'node:assert/strict';
import { BOOTSTRAP_CITIES } from '../src/lib/cities';
import { clientCatalogue } from '../src/lib/client-catalogue';
import type { Catalogue, Venue } from '../src/lib/domain';
import { hostedCatalogue } from '../server/hosted/catalogue';

const venue = {
  id: 'oslo-pub',
  city: 'oslo',
  name: 'Pub',
  address: 'Storgata 1',
  latitude: 59.91,
  longitude: 10.75,
  aliases: ['Puben'],
  access: {
    type: 'students',
    source: 'https://pub.example/access',
    checkedAt: '2026-10-01T10:00:00Z',
    notes: 'Student card required',
  },
  offers: [
    {
      id: 'lager',
      beer: 'Lager',
      price: 89,
      ml: 500,
      checkedAt: '2026-10-01T10:00:00Z',
      condition: 'Happy hour 16-18',
      source: 'https://pub.example/menu',
      sourceKind: 'menu',
    },
  ],
  reviewNotes: 'Private research',
  openingHours: { text: '12-02' },
  website: 'https://pub.example',
  googlePlaceId: 'ChIJabcdefgh',
} as unknown as Venue;
const packet: Catalogue = {
  cities: Object.values(BOOTSTRAP_CITIES),
  fetchedAt: '2026-10-01T10:00:00Z',
  source: 'Test',
  venues: [venue],
};

for (const [name, project] of [
  ['the server', hostedCatalogue],
  ['the client cache', clientCatalogue],
] as const)
  test(`${name} keeps beers, prices and specials and drops everything else`, () => {
    const [result] = project(packet).venues;
    assert.deepEqual(Object.keys(result).sort(), [
      'access',
      'address',
      'aliases',
      'city',
      'googlePlaceId',
      'id',
      'latitude',
      'longitude',
      'name',
      'offers',
    ]);
    assert.equal(result.offers[0].condition, 'Happy hour 16-18');
    assert.equal(result.offers[0].price, 89);
  });
