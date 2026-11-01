import test from 'node:test';
import assert from 'node:assert/strict';
import { privacyReplayPlan } from '../convex/privacyReplayPlan';
const row = (kind: string, ownerId: string, otherId?: string) =>
  ({ kind, ownerId, ...(otherId ? { otherId } : {}), key: '0'.repeat(64), createdAt: 1 }) as any;
test('an older pre-merge snapshot erases every alias when the canonical profile was later deleted', () => {
  const result = privacyReplayPlan([
    row('merge', 'a', 'b'),
    row('merge', 'b', 'c'),
    row('ghost', 'a'),
    row('delete', 'c'),
  ]);
  assert.deepEqual(new Set(result.deletedClosure), new Set(['a', 'b', 'c']));
  assert.equal(result.operations.length, 3);
  assert.ok(result.operations.every((r) => r.kind === 'delete'));
});
test('live merges retain their original edges before applying later restrictions; cyclic or conflicting ownership is blocked', () => {
  const records = [row('merge', 'a', 'b'), row('merge', 'b', 'c'), row('block', 'a', 'other')],
    result = privacyReplayPlan(records);
  assert.deepEqual(result.operations, records);
  assert.throws(
    () => privacyReplayPlan([row('merge', 'a', 'b'), row('merge', 'b', 'a')]),
    /Cyclic/,
  );
  assert.throws(
    () => privacyReplayPlan([row('merge', 'a', 'b'), row('merge', 'a', 'c')]),
    /Conflicting/,
  );
});
