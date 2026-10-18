import test from 'node:test';
import assert from 'node:assert/strict';
import {
  startRoundPayments,
  includeRoundMembers,
  updateRoundPayments,
} from '../src/lib/round-payments';

test('the first full rotation is shuffled once, then repeats the identical order', () => {
  const members = ['alice', 'bob', 'carol', 'dave'];
  let state = startRoundPayments(members, () => 0);
  assert.deepEqual(new Set(state.order), new Set(members));
  assert.notDeepEqual(state.order, members);
  const original = [...state.order],
    paid: string[] = [];
  for (let i = 0; i < 12; i++) {
    paid.push(state.order[state.nextIndex]);
    state = updateRoundPayments(state, {
      action: 'paid',
      id: 'payment-' + i,
      expectedVersion: state.version,
    });
  }
  assert.deepEqual(paid, [...original, ...original, ...original]);
  assert.deepEqual(state.order, original);
  assert.deepEqual(Object.values(state.counts), [3, 3, 3, 3]);
  assert.equal(state.order[state.nextIndex], original[0]);
});
test('new members append without changing the next payer; undo restores the previous payer and count', () => {
  let state = startRoundPayments(['a', 'b', 'c'], () => 0.9);
  state = updateRoundPayments(state, { action: 'paid', id: 'first', expectedVersion: 0 });
  const before = state;
  state = includeRoundMembers(state, ['a', 'b', 'c', 'd']);
  assert.deepEqual(state.order, ['a', 'b', 'c', 'd']);
  assert.equal(state.order[state.nextIndex], 'b');
  const undone = updateRoundPayments(state, { action: 'undo', id: 'first', expectedVersion: 1 });
  assert.equal(undone.order[undone.nextIndex], 'a');
  assert.equal(undone.counts.a, 0);
  assert.equal(undone.version, 2);
  assert.equal(undone.lastPayment, undefined);
  assert.throws(
    () =>
      updateRoundPayments(undone, { action: 'paid', id: 'stale', expectedVersion: before.version }),
    /order changed/,
  );
});
test('duplicate requests do not charge twice and stale simultaneous actions cannot advance another turn', () => {
  const initial = startRoundPayments(['a', 'b'], () => 0.9);
  const paid = updateRoundPayments(initial, { action: 'paid', id: 'one', expectedVersion: 0 });
  assert.equal(updateRoundPayments(paid, { action: 'paid', id: 'one', expectedVersion: 0 }), paid);
  assert.throws(
    () => updateRoundPayments(paid, { action: 'paid', id: 'two', expectedVersion: 0 }),
    /order changed/,
  );
  assert.throws(
    () => updateRoundPayments(paid, { action: 'undo', id: 'other', expectedVersion: 1 }),
    /No matching/,
  );
  assert.throws(
    () => updateRoundPayments(initial, { action: 'paid', expectedVersion: 0 }),
    /Payment ID/,
  );
  assert.throws(() => startRoundPayments(['alone'], () => 0), /two group members/);
});
