import { test } from 'node:test';
import assert from 'node:assert/strict';
import { authoritativeOffers, cheapest, type Venue } from '../src/lib/domain';
import { withNewerVenueLocation } from '../src/lib/venue-location';
import { searchVenues } from '../src/lib/venue-search';
import { corridorStops, type WalkingRoute } from '../src/lib/routes';
import { withExpansion } from '../src/lib/catalogue';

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

test('a newer menu preserves independently dated closure evidence without regressing location or listing facts', () => {
  const closed: Venue = {
    ...original,
    availability: closure,
    locationCheckedAt: '2026-10-17',
    latitude: 59.92,
    googleMapsCheckedAt: '2026-10-19',
    googleMapsUrl: 'https://www.google.com/maps?cid=1',
  };
  const refreshed: Venue = {
    ...original,
    menuCheckedAt: '2026-10-21',
    offers: [{ ...original.offers[0], id: 'new-menu', price: 95, checkedAt: '2026-10-21' }],
    locationCheckedAt: '2026-10-22',
    latitude: 59.91,
  };
  const before = structuredClone(refreshed);
  const merged = withNewerVenueLocation(refreshed, closed);
  assert.deepEqual(merged.availability, closure);
  assert.deepEqual(merged.offers, refreshed.offers);
  assert.equal(merged.menuCheckedAt, refreshed.menuCheckedAt);
  assert.equal(merged.latitude, refreshed.latitude);
  assert.equal(merged.googleMapsUrl, closed.googleMapsUrl);
  assert.equal(cheapest(merged, date), undefined);
  assert.deepEqual(refreshed, before);
});

test('only a newer explicit reopening observation restores eligibility', () => {
  const closed: Venue = { ...original, availability: closure };
  const olderOpen: Venue = {
    ...original,
    availability: { ...closure, status: 'open', checkedAt: '2026-10-19' },
  };
  assert.equal(withNewerVenueLocation(closed, olderOpen), closed);
  assert.equal(
    withNewerVenueLocation(closed, {
      ...olderOpen,
      availability: { ...olderOpen.availability!, checkedAt: 'invalid' },
    }),
    closed,
  );
  const reopened: Venue = {
    ...original,
    availability: { ...closure, status: 'open', checkedAt: '2026-10-22' },
  };
  const merged = withNewerVenueLocation(closed, reopened);
  assert.equal(merged.availability?.status, 'open');
  assert.equal(cheapest(merged, date)?.id, 'historical');
  assert.equal(searchVenues([merged], { query: 'Lantern IPA', date })[0]?.offer?.id, 'historical');
  assert.equal(corridorStops([merged], walk, date, 0)[0]?.venue.id, merged.id);
  assert.equal(
    withNewerVenueLocation(merged, closed),
    merged,
    'An older closure cannot erase the reopening',
  );
});

test('catalogue menu refreshes and older menu reopen observations merge availability independently', () => {
  const closed: Venue = { ...original, availability: closure };
  const refreshed: Venue = {
    ...original,
    menuCheckedAt: '2026-10-21',
    offers: [{ ...original.offers[0], id: 'new-menu', checkedAt: '2026-10-21' }],
  };
  const refresh = withExpansion({
    source: 'test observations',
    fetchedAt: '2026-10-21',
    venues: [closed, refreshed],
  });
  const stillClosed = refresh.venues.find((venue) => venue.id === original.id)!;
  assert.deepEqual(stillClosed.availability, closure);
  assert.equal(stillClosed.offers[0].id, 'new-menu');
  assert.equal(cheapest(stillClosed, date), undefined);

  const reopened: Venue = {
    ...original,
    availability: { ...closure, status: 'open', checkedAt: '2026-10-22' },
  };
  const update = withExpansion({ ...refresh, venues: [stillClosed, reopened] });
  const nowOpen = update.venues.find((venue) => venue.id === original.id)!;
  assert.equal(nowOpen.availability?.status, 'open');
  assert.equal(nowOpen.offers[0].id, 'new-menu', 'The reopening does not replace a newer menu');
  assert.equal(cheapest(nowOpen, date)?.id, 'new-menu');
});

test('corrected operator hours survive a newer menu carrying older hours and can be updated independently', () => {
  const corrected: Venue = {
    ...original,
    availability: closure,
    openingHours: {
      text: '',
      notes: 'Previous hours belonged to an unrelated restaurant and are withdrawn.',
      checkedAt: '2026-10-20',
      source: 'https://pub.example/contact',
      sourceKind: 'official',
    },
  };
  const menuUpdate: Venue = {
    ...original,
    menuCheckedAt: '2026-10-21',
    offers: [{ ...original.offers[0], id: 'new-menu', checkedAt: '2026-10-21' }],
    openingHours: {
      text: 'Hours imported from an unrelated restaurant.',
      checkedAt: '2026-10-19',
      source: 'https://other.example/',
      sourceKind: 'listing',
    },
  };
  const refreshed = withExpansion({
    source: 'test observations',
    fetchedAt: '2026-10-21',
    venues: [corrected, menuUpdate],
  });
  const merged = refreshed.venues.find((venue) => venue.id === original.id)!;
  assert.deepEqual(merged.openingHours, corrected.openingHours);
  assert.deepEqual(merged.availability, closure);
  assert.equal(merged.offers[0].id, 'new-menu');

  const hoursUpdate: Venue = {
    ...original,
    openingHours: {
      text: 'Monday-Friday 12:00-20:00',
      checkedAt: '2026-10-22',
      source: 'https://pub.example/contact',
      sourceKind: 'official',
    },
  };
  const updated = withNewerVenueLocation(merged, hoursUpdate);
  assert.deepEqual(updated.openingHours, hoursUpdate.openingHours);
  assert.deepEqual(
    updated.availability,
    closure,
    'New opening hours alone cannot reopen a confirmed closed venue',
  );
  assert.equal(withNewerVenueLocation(updated, menuUpdate), updated);
  assert.equal(
    withNewerVenueLocation(updated, {
      ...hoursUpdate,
      openingHours: { ...hoursUpdate.openingHours!, checkedAt: 'invalid' },
    }),
    updated,
  );
});

test('a newer price import cannot restore a wrong-branch discovery association after a location correction', () => {
  const corrected: Venue = {
    ...original,
    locationCheckedAt: '2026-10-20',
    locationSource: 'https://www.openstreetmap.org/node/5115459127',
    discoveryUrl: 'https://www.openstreetmap.org/node/5115459127',
  };
  const menuUpdate: Venue = {
    ...original,
    menuCheckedAt: '2026-10-21',
    locationCheckedAt: '2026-10-19',
    discoveryUrl: 'https://www.openstreetmap.org/node/13951392738',
    offers: [{ ...original.offers[0], id: 'new-menu', checkedAt: '2026-10-21' }],
  };
  const refreshed = withExpansion({
    source: 'test observations',
    fetchedAt: '2026-10-21',
    venues: [corrected, menuUpdate],
  });
  const venue = refreshed.venues.find((row) => row.id === original.id)!;
  assert.equal(venue.discoveryUrl, corrected.discoveryUrl);
  assert.equal(venue.locationSource, corrected.locationSource);
  assert.equal(venue.offers[0].id, 'new-menu');
});
