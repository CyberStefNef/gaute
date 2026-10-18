import { test } from 'node:test';
import assert from 'node:assert/strict';
import { restoreState } from '../src/lib/restore-state';
test('a corrupt catalogue cannot discard a healthy personal plan', async () => {
  const plan = [
    {
      id: 'saved-beer',
      venueId: 'bar',
      venue: 'Bar',
      beer: 'Lager',
      price: 50,
      ml: 500,
      done: false,
      note: '',
      condition: 'Regular',
      addedAt: '2026-10-16',
    },
  ];
  const restored = await restoreState(async <T>(key: string) => {
    if (key === 'catalogue') throw new SyntaxError('Damaged cache');
    return plan as T;
  });
  assert.deepEqual(restored.plan, plan);
  assert.equal(restored.planReadable, true);
  assert.equal(restored.catalogue, null);
});
test('unreadable saved plans are protected from being overwritten', async () => {
  const restored = await restoreState(async <T>(key: string) => {
    if (key === 'plan') throw new Error('Storage unavailable');
    return { venues: [] } as T;
  });
  assert.equal(restored.planReadable, false);
  assert.deepEqual(restored.catalogue, { venues: [] });
});
test('missing plans can be saved, but malformed plans cannot be overwritten', async () => {
  assert.equal((await restoreState(async () => null)).planReadable, true);
  assert.equal((await restoreState(async <T>() => ({ invalid: true }) as T)).planReadable, false);
});

test('a single malformed beer protects the entire stored plan from overwrite', async () => {
  for (const invalid of [[null], [42], [{ id: 'incomplete' }]]) {
    const result = await restoreState(async <T>() => invalid as T);
    assert.equal(result.planReadable, false);
    assert.equal(result.plan, null);
  }
});
