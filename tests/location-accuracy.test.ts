import test from 'node:test';
import assert from 'node:assert/strict';
import { approximatePosition, walkingRoutePosition } from '../src/lib/location-accuracy';

test('walking routes reject approximate, inaccurate, stale and invalid fixes', () => {
  const precise = { latitude: 59.91, longitude: 10.75, accuracy: 20, timestamp: Date.now() };
  assert.equal(approximatePosition(precise), false);
  assert.equal(walkingRoutePosition(precise), precise);
  for (const patch of [
    { approximate: true },
    { accuracy: null },
    { accuracy: 2000 },
    { accuracy: -1 },
    { accuracy: NaN },
    { timestamp: Date.now() - 120000 },
    { timestamp: undefined },
    { latitude: 200 },
  ])
    assert.throws(() => walkingRoutePosition({ ...precise, ...patch }), /Choose a starting point/);
});
