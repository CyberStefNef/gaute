import test from 'node:test';
import assert from 'node:assert/strict';
import { uniqueId } from '../src/lib/unique-id';

test('generated identities are distinct and satisfy server operation IDs', () => {
  const ids = Array.from({ length: 1000 }, () => uniqueId());
  assert.equal(new Set(ids).size, ids.length);
  for (const id of [...ids, uniqueId('evening-'), uniqueId('merge_')])
    assert.match(id, /^[a-z0-9_-]{8,100}$/i);
});
