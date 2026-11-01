import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchesSearch, searchClusterVenues, searchVenues } from '../src/lib/venue-search';
import type { Offer, Venue } from '../src/lib/domain';
const date = new Date('2026-10-16T18:00:00Z');
const offer = (id: string, beer: string, price: number, overrides: Partial<Offer> = {}): Offer => ({
  id,
  beer,
  price,
  ml: 500,
  checkedAt: '2026-10-16',
  condition: 'Regular menu price',
  sourceKind: 'menu',
  ...overrides,
});
const venue = (id: string, offers: Offer[], overrides: Partial<Venue> = {}): Venue => ({
  id,
  name: id,
  address: 'Oslo',
  latitude: 59.91,
  longitude: 10.75,
  offers,
  ...overrides,
});

test('cluster browsing retains matching venues, searches their names, and orders matching prices', () => {
  const a = venue('Alpha', []);
  const b = venue('Beta', []);
  const c = venue('Gamma', []);
  const hidden = venue('Excluded', []);
  const results = [a, b, c].map((venue) => ({ venue }));
  const offers = new Map([
    [a.id, offer('expensive', 'Lager', 100)],
    [b.id, offer('cheap', 'Lager', 70, { ml: 700 })],
  ]);
  const cluster = [c, hidden, a, b];
  assert.deepEqual(
    searchClusterVenues(cluster, results, '', offers).map((venue) => venue.id),
    ['Beta', 'Alpha', 'Gamma'],
  );
  assert.deepEqual(
    searchClusterVenues(cluster, results, 'gámma', offers).map((venue) => venue.id),
    ['Gamma'],
  );
  assert.deepEqual(cluster, [c, hidden, a, b], 'Opening a cluster does not reorder map data');
});

test('opening a large cluster reads the result index once instead of scanning it per venue', () => {
  let membershipReads = 0;
  const venues = Array.from({ length: 5000 }, (_, i) => venue(`pub-${i}`, []));
  const results = venues.map((venue) => ({
    get venue() {
      membershipReads++;
      return venue;
    },
  }));
  assert.equal(searchClusterVenues(venues, results, '', new Map()).length, venues.length);
  assert.equal(membershipReads, results.length);
});

test('blank browse searches keep priced and unpriced venues without reading searchable address text', () => {
  let addressReads = 0;
  const priced = venue('Priced', [offer('lager', 'Lager', 50)]);
  const unpriced = venue('Unpriced', []);
  const hidden = venue('Restricted', [], {
    access: {
      type: 'students',
      source: 'https://example.com/access',
      checkedAt: '2026-10-16',
      notes: 'Student entry',
    },
  });
  for (const row of [priced, unpriced, hidden])
    Object.defineProperty(row, 'address', {
      get() {
        addressReads++;
        return 'Oslo';
      },
    });
  for (const query of ['', '  \t ']) {
    const found = searchVenues([unpriced, hidden, priced], { query, date });
    assert.deepEqual(
      found.map((result) => result.venue.id),
      ['Priced', 'Unpriced'],
    );
    assert.equal(found[0].offer?.id, 'lager');
    assert.equal(found[1].offer, undefined);
  }
  assert.equal(addressReads, 0);
});

test('search finds non-cheapest beers and chooses the cheapest eligible matching offer', () => {
  const v = venue('Bar', [
    offer('lager', 'Lager', 50),
    offer('ipa', 'Founders IPA', 90),
    offer('ipa2', 'IPA', 80),
  ]);
  assert.equal(searchVenues([v], { query: ' ipa ', date })[0]?.offer?.id, 'ipa2');
  assert.equal(searchVenues([v], { query: 'bar', date })[0]?.offer?.id, 'lager');
  assert.equal(searchVenues([v], { query: 'bar ipa', date })[0]?.offer?.id, 'ipa2');
});
test('search respects authority, time, serving size and price filters', () => {
  const v = venue('Bar', [
    offer('old', 'Old IPA', 40, { sourceKind: 'guide' }),
    offer('timed', 'IPA', 45, { condition: 'Gyldig tirsdag hele åpningstiden' }),
    offer('small', 'IPA', 40, { ml: 400 }),
    offer('regular', 'IPA', 90),
  ]);
  assert.equal(searchVenues([v], { query: 'old', date }).length, 0);
  assert.equal(searchVenues([v], { query: 'ipa', date, exact: true })[0]?.offer?.id, 'regular');
  assert.equal(searchVenues([v], { query: 'ipa', date, max: 45 }).length, 0);
});
test('named venues remain discoverable without inventing a matching price', () => {
  assert.equal(
    searchVenues([venue('Unpriced', [])], { query: 'Unpriced', date })[0]?.offer,
    undefined,
  );
  assert.equal(
    searchVenues([venue('Expensive', [offer('a', 'Lager', 180)])], {
      query: 'Expensive',
      date,
      max: 100,
    })[0]?.offer,
    undefined,
  );
  assert.equal(searchVenues([venue('Unpriced', [])], { query: '', date }).length, 1);
});
test('search tolerates accents, punctuation, extra spaces and word order', () => {
  assert.equal(matchesSearch('Bjørn’s Café Grünerløkka', '  cafe bjorns '), true);
  assert.equal(matchesSearch('Ægir', 'aegir'), true);
  assert.equal(matchesSearch('Ölhallen 7:an', '7an'), true);
  assert.equal(matchesSearch('Ölkompaniet Järntorget', 'oelkompaniet jaerntorget'), true);
  assert.equal(matchesSearch('King’s Head', 'kingshead'), true);
  assert.equal(matchesSearch('Vinos Los Andes', 'oslo'), false);
});

test('an exact city query focuses its destination instead of matching foreign street names', () => {
  const oslo = venue('Local bar', [], { id: 'oslo-local', city: 'oslo' });
  const copenhagen = venue('Foreign bar', [], {
    id: 'copenhagen-foreign',
    city: 'copenhagen',
    address: 'Oslo Plads 1, København',
  });
  assert.deepEqual(
    searchVenues([copenhagen, oslo], { query: 'Oslo', date }).map((r) => r.venue.id),
    ['oslo-local'],
  );
  assert.equal(searchVenues([copenhagen], { query: 'Oslo Plads', date }).length, 1);
});
test('aliases find a venue without duplicating it or inventing a price', () => {
  const pub = venue('Paddington Pub', [], { aliases: ['Paddingtons', 'Paddington’s'] });
  assert.equal(searchVenues([pub], { query: 'paddingtons', date })[0]?.venue.id, pub.id);
  assert.equal(searchVenues([pub], { query: 'paddingtons', date })[0]?.offer, undefined);
});
test('nearby browsing retains unpriced pubs and places outside their offer hours', () => {
  const pubs = [
    venue('Far priced', [offer('a', 'Lager', 40)], { latitude: 59.95 }),
    venue('Nearby unpriced', []),
    venue('Lunch only', [offer('b', 'Lager', 30, { condition: 'Lunch fredag12.00–15.00' })]),
  ];
  const found = searchVenues(pubs, {
    query: '',
    date,
    position: { latitude: 59.91, longitude: 10.75 },
    sort: 'nearby',
  });
  assert.equal(found.length, 3);
  assert.equal(found[0].venue.id, 'Lunch only');
  assert.equal(found.find((row) => row.venue.id === 'Lunch only')?.offer, undefined);
  assert.equal(found.find((row) => row.venue.id === 'Nearby unpriced')?.offer, undefined);
});
test('nearby sorting prioritizes distance and puts missing coordinates last', () => {
  const venues = [
    venue('Cheap', [offer('a', 'Lager', 40)], { latitude: 59.95 }),
    venue('Near', [offer('b', 'Lager', 80)]),
    venue('Unknown', [offer('c', 'Lager', 30)], { latitude: null }),
  ];
  assert.deepEqual(
    searchVenues(venues, {
      query: '',
      date,
      position: { latitude: 59.91, longitude: 10.75 },
      sort: 'nearby',
    }).map((r) => r.venue.id),
    ['Near', 'Cheap', 'Unknown'],
  );
});
