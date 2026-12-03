import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ROUTE_GUIDE_NIGHTS, routeGuideKinds, shorterWalkKm } from '../src/lib/route-guide';

test('Gaute asks about the night, then about where next once it has stops', () => {
  assert.deepEqual(
    routeGuideKinds(false).map((item) => item.label),
    ['One beer', 'A few bars', 'Big night'],
  );
  assert.deepEqual(
    routeGuideKinds(true).map((item) => item.label),
    ['One more bar', 'A few more bars'],
  );
  // A bigger night means more bars and more walking; nobody is asked for either number.
  assert.ok(ROUTE_GUIDE_NIGHTS.big.stops > ROUTE_GUIDE_NIGHTS.few.stops);
  assert.ok(ROUTE_GUIDE_NIGHTS.big.km > ROUTE_GUIDE_NIGHTS.few.km);
});

test('a shorter walk is clearly shorter than the route on screen', () => {
  assert.equal(shorterWalkKm(2000), 1.2);
  assert.equal(shorterWalkKm(1234), 0.74);
  assert.equal(shorterWalkKm(400), 0.3);
});
