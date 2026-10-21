import test from 'node:test';
import assert from 'node:assert/strict';
import { androidRelease, needsAndroidUpgrade } from '../src/lib/native-release';

const published = { runtimeVersion: 'new-native', versionCode: 1063 };

test('only an available newer incompatible binary prompts an Android upgrade', () => {
  assert.equal(needsAndroidUpgrade(published, 'old-native', '1051'), true);
  assert.equal(needsAndroidUpgrade(published, 'new-native', '1051'), false);
  assert.equal(needsAndroidUpgrade(published, 'old-native', '1063'), false);
  assert.equal(needsAndroidUpgrade(published, 'future-native', '1070'), false);
  assert.equal(needsAndroidUpgrade(published, 'old-native', ''), false);
  assert.equal(needsAndroidUpgrade(published, 'old-native', 'invalid'), false);
});

test('release metadata excludes internal fields and rejects invalid runtime/build records', () => {
  assert.deepEqual(androidRelease({ ...published, sourceCommit: 'internal' }), published);
  for (const invalid of [
    null,
    {},
    { ...published, versionCode: 0 },
    { ...published, versionCode: '1063' },
    { ...published, runtimeVersion: '../invalid' },
  ])
    assert.throws(() => androidRelease(invalid), /Android release unavailable/);
});
