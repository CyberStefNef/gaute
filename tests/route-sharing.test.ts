import { test } from 'node:test';
import assert from 'node:assert/strict';
import { savedRouteInvite, isRoutePlan } from '../src/lib/route-sharing';
import { SHARED_BASE_URL } from '../src/lib/shared-protocol';
const token = 'a'.repeat(43);
test('saved route link contains only the public queue invite and requested route', () => {
  const result = new URL(
    savedRouteInvite(
      SHARED_BASE_URL + '/join#session=' + token + '&memberToken=secret&adminToken=owner&route=old',
      'route-123',
    ),
  );
  assert.equal(result.pathname, '/join');
  assert.deepEqual(
    [...new URLSearchParams(result.hash.slice(1))],
    [
      ['session', token],
      ['route', 'route-123'],
    ],
  );
  assert.equal(result.search, '');
});
test('saved route links reject missing invite and unsafe route identifiers', () => {
  assert.throws(() => savedRouteInvite(SHARED_BASE_URL + '/join#adminToken=secret', 'route-123'));
  assert.throws(() => savedRouteInvite(token, '../../admin'));
});
test('saved route validation blocks malformed coordinates before they reach the map', () => {
  const p = { id: 'a', name: 'Oslo S', latitude: 59.91, longitude: 10.75 };
  const walk = {
    duration: 600,
    distance: 700,
    coordinates: [
      [10.75, 59.91],
      [10.76, 59.92],
    ],
  };
  const plan = {
    start: p,
    end: { ...p, id: 'b', name: 'Finish' },
    stops: [],
    walk,
    direct: walk,
    requestedStops: 3,
    maxExtraSeconds: 600,
    considered: 0,
  };
  assert.equal(isRoutePlan(plan), true);
  assert.equal(isRoutePlan({ ...plan, minSpacingMeters: 500, mode: 'spread' }), true);
  assert.equal(isRoutePlan({ ...plan, minSpacingMeters: { bad: true } }), false);
  assert.equal(isRoutePlan({ ...plan, minSpacingMeters: -1 }), false);
  assert.equal(isRoutePlan({ ...plan, mode: 'unknown' }), false);
  assert.equal(isRoutePlan({ ...plan, excludedVenueIds: ['dismissed'], exactHalf: true }), true);
  assert.equal(isRoutePlan({ ...plan, excludedVenueIds: 'dismissed' }), false);
  assert.equal(isRoutePlan({ ...plan, excludedVenueIds: [null] }), false);
  assert.equal(isRoutePlan({ ...plan, exactHalf: 'true' }), false);
  assert.equal(
    isRoutePlan({
      ...plan,
      walk: {
        ...walk,
        coordinates: [
          [0, 0],
          [1, 1],
        ],
      },
    }),
    false,
  );
  assert.equal(
    isRoutePlan({ ...plan, stops: [{ venue: { id: 'bad' }, offer: { price: 0 } }] }),
    false,
  );
});

test('saved viewer route links preserve view-only access and discard unrelated identity fields', () => {
  const viewer = 'view.' + 'b'.repeat(64) + '.' + 'v'.repeat(43),
    origin = SHARED_BASE_URL;
  const url = savedRouteInvite(
    origin + '/join#view=' + viewer + '&adminToken=must-not-copy&memberToken=must-not-copy',
    'route-one',
  );
  assert.equal(url, origin + '/join#view=' + viewer + '&route=route-one');
  assert.ok(!url.includes('session='));
  assert.ok(!url.includes('Token='));
});
