import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withNewerVenueLocation } from '../src/lib/venue-location';
import type { Venue } from '../src/lib/domain';

const original: Venue = {
  id: 'pub',
  name: 'Pub',
  address: 'Old street 1, Oslo',
  latitude: 59.92,
  longitude: 10.72,
  offers: [],
};
const corrected: Venue = {
  ...original,
  address: 'Correct street 2, Oslo',
  latitude: 59.92764,
  longitude: 10.71544,
  locationCheckedAt: '2026-10-17T12:00:00Z',
  locationSource: 'https://www.openstreetmap.org/node/1',
  locationPrecision: 'venue',
  locationNotes: 'Matched exact operator address.',
};

test('a newer price update cannot regress an independently corrected venue location', () => {
  const refreshed: Venue = {
    ...original,
    menuCheckedAt: '2026-10-18',
    offers: [
      {
        id: 'new-price',
        beer: 'Pils',
        price: 89,
        ml: 500,
        condition: 'Regular price',
        checkedAt: '2026-10-18',
        sourceKind: 'menu',
      },
    ],
  };
  const before = structuredClone(refreshed);
  const merged = withNewerVenueLocation(refreshed, corrected);
  assert.equal(merged.latitude, corrected.latitude);
  assert.equal(merged.longitude, corrected.longitude);
  assert.equal(merged.address, corrected.address);
  assert.equal(merged.locationSource, corrected.locationSource);
  assert.deepEqual(merged.offers, refreshed.offers);
  assert.equal(merged.menuCheckedAt, refreshed.menuCheckedAt);
  assert.deepEqual(refreshed, before, 'Persisted observations are not mutated');
});

test('listing identity and geographic observations update independently', () => {
  const oldListing: Venue = {
    ...corrected,
    googleMapsUrl: 'https://www.google.com/maps?cid=123',
    googleMapsCheckedAt: '2026-10-16',
    googleMapsKind: 'premises',
    googleMapsNotes: 'The bar is inside the named hotel.',
  };
  const newListing: Venue = {
    ...original,
    googlePlaceId: 'ChIJnewobservedid',
    googleMapsCheckedAt: '2026-10-18',
    googleMapsSource: 'https://pub.example/contact',
  };
  const result = withNewerVenueLocation(oldListing, newListing);
  assert.equal(result.latitude, corrected.latitude);
  assert.equal(result.googlePlaceId, newListing.googlePlaceId);
  assert.equal(result.googleMapsSource, newListing.googleMapsSource);
  assert.equal(
    result.googleMapsUrl,
    undefined,
    'A superseded listing URL is not kept alongside a newer identity',
  );
  assert.equal(
    result.googleMapsKind,
    undefined,
    'A newer venue listing replaces a former premises qualification',
  );
  assert.equal(result.googleMapsNotes, undefined);
  assert.equal(
    withNewerVenueLocation(corrected, { ...original, locationCheckedAt: 'invalid' }),
    corrected,
  );
  assert.equal(
    withNewerVenueLocation(corrected, {
      ...corrected,
      id: 'different-pub',
      locationCheckedAt: '2026-10-19',
    }),
    corrected,
  );
});
