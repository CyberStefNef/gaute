import { test } from 'node:test';
import assert from 'node:assert/strict';
import { routeGuideAnswers } from '../src/lib/route-guide';

test("last time's answers return only when the questions could have produced them", () => {
  assert.deepEqual(routeGuideAnswers({ start: 'me', stops: 3, km: 2, extra: true }), {
    start: 'me',
    stops: 3,
    km: 2,
  });
  for (const saved of [
    null,
    'me',
    { start: 'me', stops: 3 },
    { start: 'home', stops: 3, km: 2 },
    { start: 'any', stops: 12, km: 2 },
    { start: 'centre', stops: 3, km: 2.5 },
    { start: 'centre', stops: '3', km: 2 },
  ])
    assert.equal(routeGuideAnswers(saved), undefined);
});
