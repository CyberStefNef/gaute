import test from 'node:test';
import assert from 'node:assert/strict';
import { checkGameRuntimeOutcome } from '../src/lib/game-runtime-limits';
import { GAME_LIMITS } from '../convex/gameLimits';

test('local rules enforce the same expanded default output budgets as server play', () => {
  const outcome = {
    ok: true as const,
    state: 'x'.repeat(400 * 1024),
    views: { p1: 'x'.repeat(180 * 1024) },
  };
  assert.equal(checkGameRuntimeOutcome(outcome), outcome);
  assert.throws(
    () => checkGameRuntimeOutcome({ ...outcome, state: 'x'.repeat(GAME_LIMITS.stateBytes + 1) }),
    /state exceeds/,
  );
  assert.throws(
    () =>
      checkGameRuntimeOutcome({
        ...outcome,
        views: { p1: 'é'.repeat(GAME_LIMITS.viewBytes / 2 + 1) },
      }),
    /view exceeds/,
  );
  assert.throws(
    () => checkGameRuntimeOutcome({ ...outcome, ended: 'x'.repeat(GAME_LIMITS.resultBytes + 1) }),
    /result exceeds/,
  );
  assert.deepEqual(checkGameRuntimeOutcome({ ok: false, reason: 'Wait' }), {
    ok: false,
    reason: 'Wait',
  });
});
