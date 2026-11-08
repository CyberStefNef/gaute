import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { operationsSchema, parseInput } from '../convex/validation';
import { publicPages } from '../scripts/web-public';
import { resolveBeer } from '../src/lib/beers';
import { syntheticCatalogue } from './fixtures/catalogue';
import { CITIES, cityAtPosition, cityForVenue, isCityId } from '../src/lib/cities';
import { clientCatalogue } from '../src/lib/client-catalogue';
import type { Catalogue, Venue } from '../src/lib/domain';
import { publicPlannedBeer } from '../src/lib/public-prices';
import type { SharedItem } from '../src/lib/shared-protocol';

const venue: Venue = {
  id: 'alesund-test',
  name: 'Example pub',
  address: 'Ålesund, Norway',
  ...CITIES.alesund.center,
  offers: [
    {
      id: 'alesund-test-menu',
      beer: 'Pilsner',
      price: 99,
      ml: 500,
      checkedAt: '2026-10-19',
      condition: 'Regular price',
      sourceKind: 'menu',
      source: 'https://pub.example/menu',
    },
  ],
};
const catalogue: Catalogue = {
  fetchedAt: '2026-10-19T00:00:00Z',
  source: 'Test catalogue',
  venues: [venue],
};

test('Ålesund recognizes the wider region without changing legacy Oslo records', () => {
  assert.equal(isCityId('alesund'), true);
  assert.equal(isCityId('aalesund'), false);
  assert.equal(cityForVenue(venue).id, 'alesund');
  assert.equal(cityForVenue({ id: '759' }).id, 'oslo');
  for (const point of [
    CITIES.alesund.center,
    { latitude: 62.467137, longitude: 6.351479 },
    { latitude: 62.4626, longitude: 6.3636 },
    { latitude: 62.4398361, longitude: 6.1898088 }, // Langevåg
    { latitude: 62.4894186, longitude: 5.9653679 }, // Alnes
    { latitude: 62.5581, longitude: 6.1161 }, // Vigra airport
    { latitude: 62.5029617, longitude: 6.6897043 }, // Skodje
    { latitude: 62.4146107, longitude: 6.3274049 }, // Solevågen
  ])
    assert.equal(cityAtPosition(point)?.id, 'alesund');
  assert.equal(cityAtPosition(CITIES.oslo.center)?.id, 'oslo');
  assert.equal(cityAtPosition({ latitude: 63, longitude: 6.1161 }), undefined);
  assert.equal(CITIES.alesund.timeZone, 'Europe/Oslo');
});

test('downloaded Ålesund offers and shared queue records retain their destination and NOK', () => {
  const downloaded = clientCatalogue(catalogue).venues[0];
  assert.equal(downloaded.city, 'alesund');
  assert.equal(downloaded.offers[0].currency, 'NOK');
  assert.equal(downloaded.offers[0].checkedAt, venue.offers[0].checkedAt);
  const item: SharedItem = {
    ...downloaded.offers[0],
    id: 'planned-alesund-test',
    venueId: downloaded.id,
    venue: downloaded.name,
    city: downloaded.city,
    addedAt: '2026-10-19T18:00:00Z',
    done: false,
    note: '',
    rank: 0,
  };
  const [operation] = parseInput(operationsSchema, [
    { id: 'add-alesund', type: 'add', itemId: item.id, item: publicPlannedBeer(item) },
  ]);
  assert.equal(operation.type, 'add');
  if (operation.type !== 'add') throw Error('Expected queue addition');
  assert.equal(operation.item.city, 'alesund');
  assert.equal(operation.item.currency, 'NOK');
});

test('public venue pages identify Ålesund and display literal NOK servings', () => {
  const pages = publicPages(readFileSync('public/index.html', 'utf8'), catalogue);
  const html = pages.get('/venue/alesund-test')!;
  assert.match(html, /Beer prices in Ålesund/);
  assert.match(html, /99 NOK \/ 500 ml/);
  const schema = JSON.parse(
    html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)![1],
  );
  assert.equal(schema.address, venue.address);
  assert.equal(schema.geo.latitude, venue.latitude);
  assert.equal(schema.geo.longitude, venue.longitude);
});

test('menu identities retain source context and serving formats through catalogue downloads', () => {
  const input = structuredClone(syntheticCatalogue);
  const venue = input.venues.find((venue) => venue.city === 'alesund')!;
  venue.offers = ['draught', 'bottle', 'can'].map((format, index) => ({
    ...venue.offers[0],
    id: `synthetic-format-${index}`,
    beer: 'Guinness',
    beerTypeId: 'guinness',
    menuBeer: `Guinness (${format})`,
    condition: `Regular price, ${format}`,
  }));
  const downloaded = clientCatalogue(input).venues.find((value) => value.id === venue.id)!;
  assert.deepEqual(
    downloaded.offers.map((offer) => offer.beerTypeId),
    ['guinness', 'guinness', 'guinness'],
  );
  assert.deepEqual(
    downloaded.offers.map((offer) => offer.menuBeer),
    venue.offers.map((offer) => offer.menuBeer),
  );
  assert.deepEqual(
    downloaded.offers.map((offer) => offer.condition),
    venue.offers.map((offer) => offer.condition),
  );
  assert.equal(resolveBeer('Juicy IPA'), null);
  assert.equal(resolveBeer('Bayer'), null);
});
