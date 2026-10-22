import test from 'node:test';
import assert from 'node:assert/strict';
import { androidRelease, needsAndroidUpgrade, playRelease } from '../src/lib/native-release';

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

test('only the verified Gaute alpha record can advertise a Play release', () => {
  const record = {
    packageName: 'dev.stef.gaute',
    track: 'alpha',
    runtimeVersion: '0ac4c5310e30e8ff161253299ab56c63f72c8b1e',
    versionCode: 1051,
    sourceCommit: '2559314a1a221308c761b263b2ed6f99087696e8',
    buildFingerprint: '80c36f6e4ba8009c610a7c345960b9320d5a4615',
    bundleSha256: 'a'.repeat(64),
    releaseLifecycleState: 'RELEASE_LIFECYCLE_STATE_PUBLISHED',
    verifiedAt: '2026-10-22T09:00:00.000Z',
  };
  const publicRelease = { runtimeVersion: record.runtimeVersion, versionCode: 1051 };
  assert.deepEqual(playRelease(record), publicRelease);
  assert.equal(needsAndroidUpgrade(publicRelease, record.runtimeVersion, '1051'), false);
  for (const invalid of [
    null,
    [],
    publicRelease,
    { ...record, packageName: 'dev.stef.gaute.dev' },
    { ...record, track: 'internal' },
    { ...record, track: 'production' },
    { ...record, runtimeVersion: 'gaute-native-5' },
    { ...record, runtimeVersion: 'G'.repeat(40) },
    { ...record, buildFingerprint: '' },
    { ...record, sourceCommit: '' },
    { ...record, bundleSha256: '' },
    { ...record, releaseLifecycleState: 'RELEASE_LIFECYCLE_STATE_IN_REVIEW' },
    { ...record, verifiedAt: '' },
    { ...record, versionCode: 0 },
    { ...record, versionCode: 2100000001 },
    { ...record, versionCode: 1.5 },
  ])
    assert.throws(() => playRelease(invalid), /Android release unavailable/);
});
