import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cheapest, type Catalogue, type Venue } from '../src/lib/domain';
import { clientCatalogue } from '../src/lib/client-catalogue';
import { searchVenues } from '../src/lib/venue-search';
import { offerForDisplay } from '../src/lib/price-display';
import { unpricedMapVenue } from '../src/lib/map-points';
import { corridorStops, type WalkingRoute } from '../src/lib/routes';
import { routeVenueAccess } from '../src/lib/route-venue-access';
import { publicSavedPlan } from '../src/lib/public-prices';
import { routeFixture } from './route-fixture';
import {
  VENUE_ACCESS_LABELS,
  validVenueAccess,
  venueVisibilityPreference,
  visibleVenue,
} from '../src/lib/venue-access';

const date = new Date('2026-10-21T18:00:00Z');
const venue: Venue = {
  id: 'access-fixture',
  name: 'Example Club',
  city: 'oslo',
  address: 'Oslo',
  latitude: 59.91,
  longitude: 10.75,
  offers: [
    {
      id: 'lager',
      beer: 'Lager',
      price: 30,
      ml: 500,
      condition: 'Regular price',
      sourceKind: 'menu',
      checkedAt: '2026-10-20',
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
const access = (type: NonNullable<Venue['access']>['type']): NonNullable<Venue['access']> => ({
  type,
  source: 'https://example.com/access',
  checkedAt: '2026-10-20T12:00:00Z',
  notes: 'Entry requirements published by the operator.',
});

for (const type of Object.keys(VENUE_ACCESS_LABELS) as NonNullable<Venue['access']>['type'][]) {
  if (type === 'public' || type === 'unknown') continue;
  test(`${type} survives offline catalogue storage and requires an explicit visibility choice`, () => {
    const input: Catalogue = {
      fetchedAt: '2026-10-20T12:00:00Z',
      source: 'Access review',
      venues: [{ ...venue, access: access(type) }],
    };
    const restored = clientCatalogue(JSON.parse(JSON.stringify(clientCatalogue(input))));
    const saved = restored.venues[0];
    assert.deepEqual(saved.access, input.venues[0].access);
    assert.equal(saved.offers.length, 1, 'Visibility must not delete price history');
    assert.equal(visibleVenue(saved), false);
    assert.deepEqual(searchVenues(restored.venues, { query: '', date }), []);
    assert.deepEqual(searchVenues(restored.venues, { query: 'Example Club', date }), []);
    const included = searchVenues(restored.venues, { query: '', date, showRestrictedVenues: true });
    assert.equal(included[0]?.venue.id, saved.id);
    assert.equal(included[0]?.offer, undefined, 'Opt-in is not proof of unrestricted entry');
    assert.equal(included[0]?.displayOffer?.price, 30);
    assert.equal(offerForDisplay(saved, date)?.price, 30);
    assert.equal(cheapest(saved, date), undefined);
    assert.deepEqual(corridorStops([saved], walk, date, 0), []);
    assert.equal(unpricedMapVenue(saved), true, 'Opted-in places can use neutral map markers');
    assert.equal(restored.venues.length, 1);
  });
}

test('public, unreviewed and older venue records remain browsable', () => {
  for (const entry of [
    venue,
    { ...venue, access: access('public') },
    { ...venue, access: access('unknown') },
  ]) {
    assert.equal(visibleVenue(entry), true);
    assert.equal(searchVenues([entry], { query: '', date })[0]?.offer?.price, 30);
  }
});

test('venue visibility defaults off and restores only an explicit saved boolean opt-in', () => {
  for (const value of [undefined, null, false, 'true', 'false', 1, {}, []])
    assert.equal(venueVisibilityPreference(value), false);
  assert.equal(venueVisibilityPreference(JSON.parse(JSON.stringify(true))), true);
});

test('malformed access metadata is rejected before it can affect venue visibility', () => {
  assert.equal(validVenueAccess(undefined), true);
  assert.equal(validVenueAccess(access('public')), true);
  for (const value of [
    null,
    {},
    { ...access('public'), type: 'all' },
    { ...access('public'), type: '__proto__' },
    { ...access('public'), checkedAt: 'bad' },
    { ...access('public'), source: 'javascript:alert(1)' },
    { ...access('public'), notes: '' },
  ]) {
    assert.equal(validVenueAccess(value), false);
    assert.throws(
      () =>
        clientCatalogue({
          fetchedAt: '2026-10-20T12:00:00Z',
          source: 'Access review',
          venues: [{ ...venue, access: value }],
        }),
      /Invalid catalogue venue/,
    );
  }
});

test('saved routes retain snapshots while current access controls display and repricing', () => {
  const point = { id: 'start', name: 'Start', latitude: 59.91, longitude: 10.74 };
  const plan = {
    start: point,
    end: point,
    walk,
    direct: walk,
    requestedStops: 1,
    maxExtraSeconds: 300,
    considered: 1,
    stops: [{ venue, offer: venue.offers[0] }],
  };
  const original = structuredClone(plan);
  const current = { ...venue, access: access('members-and-guests') };
  assert.equal(routeVenueAccess(plan, [current]).plan.stops.length, 0);
  assert.equal(routeVenueAccess(plan, [current]).restrictedStops, true);
  const included = routeVenueAccess(plan, [current], true);
  assert.deepEqual(included.plan.stops[0].venue.access, current.access);
  assert.deepEqual(publicSavedPlan(included.plan).stops[0].venue.access, current.access);
  assert.deepEqual(plan, original, 'Shared and saved snapshots are never deleted or mutated');
});

for (const status of ['temporarily-closed', 'permanently-closed'] as const) {
  test(`a saved route requires replanning after a stop becomes ${status}`, () => {
    const plan = routeFixture([{ venue, offer: venue.offers[0] }]);
    const original = structuredClone(plan);
    const current: Venue = {
      ...venue,
      availability: {
        status,
        checkedAt: '2026-10-29',
        source: 'https://example.com/status',
      },
    };
    for (const showRestricted of [false, true]) {
      const review = routeVenueAccess(plan, [current], showRestricted);
      assert.equal(review.unavailableStops, true);
      assert.equal(review.restrictedStops, false);
      assert.equal(review.plan.stops.length, 1, 'Historical stops remain available to review');
      assert.equal(review.plan.stops[0].venue.availability?.status, status);
      assert.equal(cheapest(review.plan.stops[0].venue, date), undefined);
      assert.equal(
        routeVenueAccess(plan, [
          { ...current, availability: { ...current.availability!, status: 'open' } },
        ]).unavailableStops,
        false,
      );
    }
    assert.deepEqual(plan, original);
    assert.equal(
      routeVenueAccess(plan, []).unavailableStops,
      false,
      'Missing catalogue data does not invent a closure',
    );
  });
}
