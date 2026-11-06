import test from 'node:test';
import assert from 'node:assert/strict';
import { activityTime } from '../src/lib/activity-time';

const now = new Date(2026, 10, 1, 18, 0).getTime();

test('activity shows only the time today and adds the date otherwise', () => {
  assert.equal(activityTime(new Date(2026, 10, 1, 15, 56).getTime(), now, 'nb-NO'), '15:56');
  const earlier = activityTime(new Date(2026, 9, 30, 21, 5).getTime(), now, 'nb-NO');
  assert.match(earlier, /30/);
  assert.match(earlier, /21:05/);
  assert.doesNotMatch(earlier, /2026/);
});
