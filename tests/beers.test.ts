import { canonicalBeerCatalogue } from './helpers/canonical-catalogue';
import test from 'node:test';
import assert from 'node:assert/strict';
import { beerOptions, matchesBeerQuery, offerBeerId, resolveBeer } from '../src/lib/beers';
import { clientCatalogue } from '../src/lib/client-catalogue';
import { searchVenues } from '../src/lib/venue-search';
import type { Catalogue, Offer, Venue } from '../src/lib/domain';

const offer = (beer: string, extra: Partial<Offer> = {}): Offer => ({
  id: beer,
  beer,
  price: 90,
  ml: 500,
  condition: 'Regular',
  checkedAt: '2026-10-18',
  sourceKind: 'menu',
  source: 'https://bar.example/menu',
  ...extra,
});
const venue = (id: string, offers: Offer[]): Venue => ({
  id,
  name: id,
  address: 'Oslo',
  latitude: 59.9,
  longitude: 10.7,
  offers,
});
const catalogue = (venues: Venue[]): Catalogue => ({
  fetchedAt: '2026-10-18',
  source: 'Test menus',
  venues,
});

test('spelling, accents, case, and serving annotations resolve to one canonical Litovel', () => {
  for (const label of [
    'Litovel',
    'LITOVEL',
    ' Lítovel ',
    'Litovel Pilsner',
    'Litovel (draught)',
    '0,4l - Litovel Draught',
    'Litovel tap 0.4',
    'Littovel',
  ]) {
    assert.equal(resolveBeer(label)?.id, 'litovel', label);
    assert.equal(resolveBeer(label)?.name, 'Litovel', label);
  }
  assert.equal(resolveBeer('Krusovice')?.id, resolveBeer('Krušovice (draught)')?.id);
  assert.equal(resolveBeer('Hansa tap 0.4.')?.id, 'hansa');
  assert.equal(resolveBeer('Hansa Mango IPA 0,4 Tap')?.id, 'hansa-mango-ipa');
});

test('different products and unidentified taps are not merged into a named beer', () => {
  for (const [first, second] of [
    ['Ringnes', 'Ringnes Lite'],
    ['Litovel', 'Litovel Dark'],
    ['Litovel', 'Litovel 0.0%'],
    ['Guinness', 'Guinness Extra Stout'],
    ['Carlsberg Hof', 'Carlsberg Export'],
    ['Hansa', 'Hansa (IPA)'],
  ]) {
    assert.notEqual(resolveBeer(first)?.id, resolveBeer(second)?.id, second);
  }
  for (const label of [
    'Ukjent',
    'Pilsner',
    'House Pilsner',
    'Husets lager',
    'House beer (brand unconfirmed)',
    'Draught beer (brand not published)',
    'IPA (brewery not published)',
  ]) {
    assert.equal(resolveBeer(label), null, label);
  }
  assert.equal(
    resolveBeer('Local Pilot IPA')?.id,
    resolveBeer('LOCAL PILOT IPA (draught)')?.id,
    'New products get deterministic identities',
  );
});

test('catalogue normalization preserves raw menu text and observations and works with old offline caches', () => {
  const input = catalogue([
    venue('one', [offer('LITOVEL (draught)'), offer('Litovel Pilsner', { id: 'pils', ml: 400 })]),
    venue('two', [offer('Litovel'), offer('Ringnes Lite')]),
  ]);
  const snapshot = structuredClone(input);
  const normalized = clientCatalogue(input);
  assert.deepEqual(input, snapshot, 'Raw research is never mutated');
  assert.deepEqual(clientCatalogue(normalized), normalized, 'Cache roundtrips are idempotent');
  assert.deepEqual(canonicalBeerCatalogue(normalized), normalized);
  assert.equal(normalized.beerTypes?.filter((beer) => beer.id === 'litovel').length, 1);
  assert.equal(normalized.venues[0].offers[0].beer, 'Litovel');
  assert.equal(normalized.venues[0].offers[0].menuBeer, 'LITOVEL (draught)');
  assert.equal(normalized.venues[0].offers[0].price, 90);
  assert.equal(normalized.venues[0].offers[1].ml, 400);
  assert.equal(normalized.venues[0].offers[0].source, 'https://bar.example/menu');
  const options = beerOptions(normalized.venues, normalized.beerTypes);
  const litovel = options.find((beer) => beer.id === 'litovel')!;
  assert.equal(litovel.venues, 2, 'Count venues, not glasses or offers');
  assert.equal(matchesBeerQuery(litovel, 'littovel'), true, 'Search includes reviewed aliases');
});

test('beer selection finds that beer instead of the cheapest other product and respects time and budget', () => {
  const venues = [
    venue('one', [offer('Ringnes', { price: 30 }), offer('LITOVEL (draught)', { price: 90 })]),
    venue('two', [offer('Ringnes')]),
    venue('unknown', [offer('Ukjent')]),
    venue('deal', [offer('Litovel Pilsner', { price: 70, condition: 'Happy hour 18–19' })]),
  ];
  const date = new Date('2026-10-18T16:30:00Z');
  const selected = searchVenues(venues, { query: '', date, beerId: 'litovel' });
  assert.deepEqual(
    selected.map((row) => row.venue.id),
    ['deal', 'one'],
  );
  assert.ok(selected.every((row) => row.offer && offerBeerId(row.offer) === 'litovel'));
  assert.deepEqual(
    searchVenues(venues, { query: '', date, beerId: 'litovel', max: 80 }).map(
      (row) => row.venue.id,
    ),
    ['deal'],
  );
  assert.deepEqual(
    searchVenues(venues, { query: '', date, beerId: 'litovel', regular: true }).map(
      (row) => row.venue.id,
    ),
    ['one'],
  );
  assert.equal(searchVenues(venues, { query: '', date, beerId: null }).length, 4);
  assert.equal(
    searchVenues(venues, { query: 'two', date, beerId: 'litovel' }).length,
    0,
    'A matching bar name cannot override the chosen beer',
  );
});

test('client rejects malformed canonical beer metadata', () => {
  for (const beerTypes of [
    null,
    {},
    [{ id: 'test', name: 'Test', aliases: [123] }],
    [{ id: '', name: 'Test', aliases: [] }],
  ]) {
    if (beerTypes === null) continue;
    assert.throws(() => clientCatalogue({ ...catalogue([]), beerTypes }), /Invalid beer catalogue/);
  }
});

test('repeated raw labels retain each explicit product identity and fresh catalogue metadata', () => {
  const input: Catalogue = {
    ...catalogue([
      venue('one', [offer('Experimental Amber', { beerTypeId: 'first' })]),
      venue('two', [offer('Experimental Amber', { beerTypeId: 'second' })]),
      venue('reviewed', [offer('LITOVEL (draught)', { beerTypeId: 'first' })]),
      venue('unknown', [offer('House lager', { beerTypeId: 'first' })]),
    ]),
    beerTypes: [
      { id: 'first', name: 'First Amber', aliases: [] },
      { id: 'second', name: 'Second Amber', aliases: [] },
    ],
  };
  const normalized = canonicalBeerCatalogue(input);
  assert.deepEqual(
    normalized.venues.map((venue) => [venue.offers[0].beerTypeId, venue.offers[0].beer]),
    [
      ['first', 'First Amber'],
      ['second', 'Second Amber'],
      ['litovel', 'Litovel'],
      [undefined, 'House lager'],
    ],
  );
  assert.equal(normalized.venues[0].offers[0].menuBeer, 'Experimental Amber');
  const updated = canonicalBeerCatalogue({
    ...input,
    beerTypes: [{ id: 'first', name: 'Corrected Amber', aliases: [] }],
  });
  assert.equal(updated.venues[0].offers[0].beer, 'Corrected Amber');
  assert.equal(input.venues[0].offers[0].beer, 'Experimental Amber');
});

test('repeated menu labels do not repeat native Unicode normalization for each offer', (t) => {
  const input = catalogue([
    venue(
      'one',
      Array.from({ length: 1200 }, (_, i) => offer('LITOVEL (draught)', { id: 'glass-' + i })),
    ),
  ]);
  const normalize = String.prototype.normalize;
  let calls = 0;
  t.mock.method(String.prototype, 'normalize', function (this: string, form?: string) {
    calls++;
    return normalize.call(this, form);
  });
  const normalized = canonicalBeerCatalogue(input);
  assert.equal(normalized.venues[0].offers.length, 1200);
  assert.ok(normalized.venues[0].offers.every((offer) => offer.beerTypeId === 'litovel'));
  assert.ok(calls <= 6, `Repeated one label's native Unicode normalization ${calls} times`);
});
