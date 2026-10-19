import { test } from 'node:test';
import assert from 'node:assert/strict';
import { authoritativeOffers, cheapest, type Venue } from '../src/lib/domain';
import { searchVenues } from '../src/lib/venue-search';
import { corridorStops, type WalkingRoute } from '../src/lib/routes';

const date = new Date('2026-10-21T18:00:00Z');
const original: Venue = {
  id: 'availability-review-fixture',
  name: 'Harbour Pub',
  city: 'oslo',
  address: 'Langkaia 1, Oslo',
  latitude: 59.91,
  longitude: 10.75,
  offers: [
    {
      id: 'historical',
      beer: 'Lantern IPA',
      price: 89,
      ml: 500,
      condition: 'Regular menu price',
      checkedAt: '2026-10-16',
      sourceKind: 'menu',
    },
  ],
};
const walk: WalkingRoute = {
  coordinates: [
    [10.74, 59.91],
    [10.76, 59.91],
  ],
  distance: 1000,
  duration: 800,
};
const closure: NonNullable<Venue['availability']> = {
  status: 'temporarily-closed',
  checkedAt: '2026-10-20T12:00:00Z',
  source: 'https://pub.example/status',
  notes: 'Operator says reopening is pending.',
};

for (const status of ['temporarily-closed', 'permanently-closed'] as const) {
  test(`${status} excludes prices and route stops while retaining historical observations`, () => {
    const venue: Venue = { ...original, availability: { ...closure, status } };
    const before = structuredClone(venue);
    assert.deepEqual(authoritativeOffers(venue), []);
    assert.equal(cheapest(venue, date), undefined);
    assert.deepEqual(searchVenues([venue], { query: 'Lantern IPA', date }), []);
    assert.deepEqual(corridorStops([venue], walk, date, 0), []);
    assert.equal(searchVenues([venue], { query: 'Harbour Pub', date })[0]?.offer, undefined);
    assert.deepEqual(venue, before, 'Historical prices and closure evidence remain intact');
  });
}

test('venues without an availability observation and explicitly open venues retain eligible prices', () => {
  for (const venue of [
    original,
    { ...original, availability: { ...closure, status: 'open' as const } },
  ]) {
    assert.equal(cheapest(venue, date)?.id, 'historical');
    assert.equal(searchVenues([venue], { query: 'Lantern IPA', date })[0]?.offer?.id, 'historical');
    assert.equal(corridorStops([venue], walk, date, 0)[0]?.venue.id, venue.id);
  }
});
