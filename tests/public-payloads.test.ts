import test from 'node:test';
import assert from 'node:assert/strict';
import type { Offer, Venue } from '../src/lib/domain';
import { publicPlannedBeer, publicSavedPlan } from '../src/lib/public-prices';
import { validPriceEstimate } from '../src/lib/price-estimates';
import { validVolumeEstimate } from '../src/lib/serving-evidence';
import { routeFixture } from './route-fixture';
import { validBeerCounts } from '../src/lib/tonight';

const offer: Offer = {
  id: 'offer',
  beer: 'Beer',
  price: 60,
  ml: 500,
  condition: 'Regular price',
  sourceKind: 'menu',
  source: 'https://example.org/menu',
  checkedAt: '2026-10-29',
};
const priceEstimate = {
  low: 50,
  high: 70,
  basis: 'Comparable menus',
  confidence: 'low' as const,
  sources: ['https://example.org/menu'],
};
const volumeEstimate = {
  basis: 'Menu photograph',
  confidence: 'medium' as const,
  sources: ['https://example.org/photo'],
  alternativesMl: [400],
};

test('planned item projection strips undeclared payloads and preserves counters, ordering and ownership', () => {
  const unexpectedPayload = 'x'.repeat(800000);
  const item = {
    ...offer,
    venueId: 'pub',
    venue: 'Pub',
    note: 'Keep this note',
    done: true,
    addedAt: '2026-10-29',
    rank: 7,
    deleted: true,
    createdByMemberId: 'host',
    noteByMemberId: 'author',
    beerCounts: { host: 3 },
    priceEstimate: { ...priceEstimate, unexpectedPayload },
    volumeEstimate: { ...volumeEstimate, unexpectedPayload },
    unexpectedPayload,
  };
  const projected = publicPlannedBeer(item);
  assert.equal(Object.hasOwn(projected, 'unexpectedPayload'), false);
  assert.equal(Object.hasOwn(projected, 'checkedAt'), false);
  assert.equal(Object.hasOwn(projected.priceEstimate!, 'unexpectedPayload'), false);
  assert.equal(Object.hasOwn(projected.volumeEstimate!, 'unexpectedPayload'), false);
  assert.equal(projected.rank, 7);
  assert.equal(projected.deleted, true);
  assert.equal(projected.createdByMemberId, 'host');
  assert.equal(projected.noteByMemberId, 'author');
  assert.equal(projected.note, 'Keep this note');
  assert.deepEqual(projected.beerCounts, { host: 3 });
  assert.notEqual(projected.beerCounts, item.beerCounts);
  assert.deepEqual(projected.priceEstimate, priceEstimate);
  assert.deepEqual(projected.volumeEstimate, volumeEstimate);
  assert.ok(JSON.stringify(projected).length < 2048);
  assert.equal(item.unexpectedPayload.length, 800000);
});

test('saved route projection strips unknown root, endpoint, walk and access metadata', () => {
  const unexpectedPayload = 'x'.repeat(800000);
  const venue: Venue = {
    id: 'pub',
    name: 'Pub',
    address: 'Street',
    latitude: 59.91,
    longitude: 10.75,
    offers: [offer],
    access: {
      type: 'public',
      source: 'https://example.org/access',
      checkedAt: '2026-10-29',
      notes: 'Public walk-in service',
    },
  };
  const base = routeFixture([{ venue, offer }]);
  const plan = {
    ...base,
    unexpectedPayload,
    start: { ...base.start, unexpectedPayload },
    walk: { ...base.walk, unexpectedPayload },
    stops: [{ venue: { ...venue, access: { ...venue.access!, unexpectedPayload } }, offer }],
    exactHalf: false,
    minSpacingMeters: 0,
    excludedVenueIds: ['excluded'],
    mode: 'cheapest' as const,
  };
  const projected = publicSavedPlan(plan);
  for (const value of [
    projected,
    projected.start,
    projected.walk,
    projected.stops[0].venue.access!,
  ])
    assert.equal(Object.hasOwn(value, 'unexpectedPayload'), false);
  assert.deepEqual(projected.walk.coordinates, base.walk.coordinates);
  assert.notEqual(projected.walk.coordinates[0], base.walk.coordinates[0]);
  assert.deepEqual(projected.stops[0].venue.access, venue.access);
  assert.equal(projected.exactHalf, false);
  assert.equal(projected.minSpacingMeters, 0);
  assert.equal(projected.mode, 'cheapest');
  assert.deepEqual(projected.excludedVenueIds, ['excluded']);
  assert.ok(JSON.stringify(projected).length < 2048);
});

test('declared evidence fields cannot carry unbounded text, collections or expanded URLs', () => {
  const large = 'x'.repeat(800000);
  const expandedUrl = 'https://example.org/' + 'ø'.repeat(600);
  assert.ok(expandedUrl.length < 2000);
  assert.ok(new URL(expandedUrl).href.length > 2000);
  for (const extra of [
    { basis: large },
    { sources: Array.from({ length: 1000 }, () => 'https://example.org/menu') },
    { sources: ['https://example.org/' + large] },
    { sources: [expandedUrl] },
  ]) {
    assert.equal(validPriceEstimate({ ...priceEstimate, ...extra }, 60), false);
    assert.equal(validVolumeEstimate({ ...volumeEstimate, ...extra }), false);
  }
  assert.equal(
    validVolumeEstimate({ ...volumeEstimate, alternativesMl: Array(1000).fill(400) }),
    false,
  );
});

test('beer counters accept plain records and reject opaque binary or collection objects', () => {
  assert.equal(validBeerCounts({ host: 3 }), true);
  assert.equal(validBeerCounts(Object.assign(Object.create(null), { host: 3 })), true);
  for (const counters of [new ArrayBuffer(800000), new Map(), new Set(), new Date()])
    assert.equal(validBeerCounts(counters), false);
  assert.throws(
    () =>
      publicPlannedBeer({
        ...offer,
        venueId: 'pub',
        venue: 'Pub',
        done: false,
        note: '',
        addedAt: '2026-10-29',
        beerCounts: new ArrayBuffer(800000) as unknown as Record<string, number>,
      }),
    /Invalid beer counts/,
  );
});
