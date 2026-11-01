import test from 'node:test';
import assert from 'node:assert/strict';
import { matchPlace } from '../src/lib/google-place-match';

const target = { name: 'Café Malmö Öl', latitude: 55.6, longitude: 13 };
const candidate = (id: string, name: string, latitude = 55.6) => ({
  id,
  name,
  latitude,
  longitude: 13,
});

test('a nearby place with the same name matches, ignoring accents and bar words', () => {
  assert.equal(matchPlace(target, [candidate('a', 'Malmo Ol Bar')])?.id, 'a');
});

test('a similar name too far away never matches', () => {
  assert.equal(matchPlace(target, [candidate('a', 'Malmö Öl', 55.61)]), undefined);
});

test('a neighbouring business with another name never matches', () => {
  assert.equal(matchPlace(target, [candidate('a', 'Pizza Palace')]), undefined);
});

test('two different listings that both fit are left to name search', () => {
  assert.equal(
    matchPlace(target, [candidate('a', 'Malmö Öl'), candidate('b', 'Malmö Öl')]),
    undefined,
  );
});
