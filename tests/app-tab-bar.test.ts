import test from 'node:test';
import assert from 'node:assert/strict';
import { plainClick } from '../src/lib/navigation';

test('only a plain primary click is handled in-app', () => {
  assert.equal(plainClick({}), true);
  assert.equal(plainClick({ button: 0 }), true);
  for (const modified of [
    { metaKey: true },
    { ctrlKey: true },
    { shiftKey: true },
    { altKey: true },
    { button: 1 },
  ])
    assert.equal(plainClick(modified), false);
});
