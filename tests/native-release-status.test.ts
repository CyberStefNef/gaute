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

test('a verified running bridge avoids a binary prompt only for the audited native runtime', () => {
  const oldRuntime = '0ac4c5310e30e8ff161253299ab56c63f72c8b1e';
  const current = {
    runtimeVersion: '80c36f6e4ba8009c610a7c345960b9320d5a4615',
    versionCode: 1072,
  };
  const metadata = { compatibleNativeRuntimeVersion: current.runtimeVersion };
  assert.equal(needsAndroidUpgrade(current, oldRuntime, '1051'), true);
  assert.equal(needsAndroidUpgrade(current, oldRuntime, '1051', metadata), false);
  assert.equal(
    needsAndroidUpgrade(
      { runtimeVersion: 'future-native-abi', versionCode: 1080 },
      oldRuntime,
      '1051',
      metadata,
    ),
    true,
  );
  for (const invalid of [
    null,
    {},
    current.runtimeVersion,
    { compatibleNativeRuntimeVersion: true },
    { compatibleNativeRuntimeVersion: 'a-different-runtime' },
  ])
    assert.equal(needsAndroidUpgrade(current, oldRuntime, '1051', invalid), true);
});
