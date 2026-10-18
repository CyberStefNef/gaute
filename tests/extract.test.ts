import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractLiteral } from '../server/extract';
test('reads structured source data without executing scripts', () => {
  const data = extractLiteral(
    'stuff bars:[{name:"Bar",size:.4,price:59,active:true}], next:null',
    'bars:',
  );
  assert.deepEqual(data, [{ name: 'Bar', size: 0.4, price: 59, active: true }]);
});
test('rejects executable source and missing/changed structures', () => {
  assert.throws(() => extractLiteral('bars:[{price:process.exit(1)}]', 'bars:'));
  assert.throws(() => extractLiteral('different source', 'bars:'));
  assert.throws(() => extractLiteral('bars:[{get price(){return 1}}]', 'bars:'));
});
