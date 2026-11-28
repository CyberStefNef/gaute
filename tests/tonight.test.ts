import test from 'node:test';
import assert from 'node:assert/strict';
import {
  beerCount,
  plannedBars,
  movePlannedBar,
  reorderPlannedBar,
  remainingBarCount,
} from '../src/lib/tonight';
import { applyOperations, type SharedItem } from '../src/lib/shared-protocol';
import { restoreState } from '../src/lib/restore-state';
const item = (id: string, venueId = 'bar-a'): SharedItem => ({
  id,
  kind: 'bar',
  venueId,
  venue: venueId,
  beer: '',
  price: 0,
  ml: 0,
  done: false,
  note: '',
  condition: '',
  addedAt: '2026-10-17',
  rank: 0,
});

test('legacy beer entries become one bar without discarding saved data or counting planned drinks', () => {
  const a = {
    ...item('one'),
    beer: 'Lager',
    price: 60,
    ml: 500,
    note: 'Existing data',
    done: true,
  };
  const b = { ...item('two'), beerCounts: { alice: 2 } };
  const bars = plannedBars([a, item('three', 'bar-b'), b]);
  assert.equal(bars.length, 2);
  assert.equal(bars[0].done, false);
  assert.deepEqual(bars[0].entries, [a, b]);
  assert.equal(beerCount(bars[0].entries, 'alice'), 2);
  assert.equal(beerCount(bars[0].entries, 'bob'), 0);
});

test('counter operations keep independent people separate and clamp decrements at zero', () => {
  const original = item('one');
  const changed = applyOperations({ revision: 0, items: [original] }, [
    { id: 'a', itemId: 'one', type: 'drink', memberId: 'alice', delta: 1 },
    { id: 'b', itemId: 'one', type: 'drink', memberId: 'bob', delta: -1 },
    { id: 'c', itemId: 'one', type: 'drink', memberId: 'bob', delta: 1 },
    { id: 'd', itemId: 'one', type: 'drink', memberId: 'alice', delta: 1 },
  ]);
  assert.deepEqual(changed.items[0].beerCounts, { alice: 2, bob: 1 });
  assert.equal(original.beerCounts, undefined);
  const removed = applyOperations(changed, [
    { id: 'e', itemId: 'one', type: 'remove' },
    { id: 'f', itemId: 'one', type: 'drink', memberId: 'alice', delta: 1 },
  ]);
  assert.equal(removed.items[0].deleted, true);
  assert.equal(removed.items[0].beerCounts?.alice, 2);
});

test('moving bars preserves duplicate entries and skips the separate visited section', () => {
  const a = item('a'),
    duplicate = item('a2'),
    visited = { ...item('v', 'visited'), done: true },
    b = item('b', 'bar-b');
  assert.deepEqual(
    movePlannedBar([a, visited, b, duplicate], 'bar-a', 1).map((x) => x.id),
    ['b', 'v', 'a', 'a2'],
  );
  assert.deepEqual(movePlannedBar([a, b], 'bar-a', -1), [a, b]);
});

test('unpriced bars and personal beer counters survive storage restoration', async () => {
  const plan = [{ ...item('unpriced'), beerCounts: { personal: 3 } }];
  const restored = await restoreState(async <T>(key: string) =>
    key === 'plan' ? (plan as T) : null,
  );
  assert.equal(restored.planReadable, true);
  assert.equal(beerCount(restored.plan!, 'personal'), 3);
  const invalid = [{ ...item('bad'), kind: undefined }];
  assert.equal(
    (await restoreState(async <T>(key: string) => (key === 'plan' ? (invalid as T) : null)))
      .planReadable,
    false,
  );
});

test('dragging retains current counters, new bars, duplicates and visited positions', () => {
  const a = { ...item('a'), beerCounts: { alice: 3 } };
  const duplicate = item('a2');
  const visited = { ...item('v', 'visited'), done: true };
  const b = item('b', 'bar-b'),
    c = item('c', 'bar-c'),
    added = item('new', 'new-bar');
  const plan = [a, visited, b, c, duplicate, added];
  const down = reorderPlannedBar(plan, 'bar-a', undefined, false);
  assert.deepEqual(
    down.map((x) => x.id),
    ['b', 'v', 'c', 'new', 'a', 'a2'],
  );
  assert.equal(down.at(-2), a);
  assert.deepEqual(
    reorderPlannedBar(down, 'bar-a', 'bar-b', false).map((x) => x.id),
    ['a', 'a2', 'v', 'b', 'c', 'new'],
  );
  assert.equal(reorderPlannedBar(plan, 'bar-a', 'deleted', false), plan);
  assert.equal(reorderPlannedBar(plan, 'deleted', 'bar-b', false), plan);
  assert.equal(reorderPlannedBar(plan, 'bar-a', 'bar-b', true), plan);
  assert.equal(reorderPlannedBar(plan, 'bar-a', 'visited', false), plan);
  assert.equal(reorderPlannedBar(plan, 'bar-a', 'bar-b', false), plan);
});

test('the Tonight badge counts remaining stops of a plan that is still on', () => {
  const plan = [{ ...item('one'), done: true }, item('two', 'bar-b'), item('three', 'bar-b')];
  const state = {
    plan,
    shared: false,
    groupClosed: false,
    leftTonight: false,
    groupUnavailable: false,
  };
  assert.equal(remainingBarCount(state), 1);
  assert.equal(remainingBarCount({ ...state, plan: [] }), 0);
  assert.equal(remainingBarCount({ ...state, plan: [{ ...item('one'), done: true }] }), 0);
  for (const ended of ['groupClosed', 'leftTonight', 'groupUnavailable'] as const) {
    assert.equal(remainingBarCount({ ...state, shared: true, [ended]: true }), 0);
    // A personal plan is not hidden by a stale group flag.
    assert.equal(remainingBarCount({ ...state, [ended]: true }), 1);
  }
});
