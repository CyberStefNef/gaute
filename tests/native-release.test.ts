import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nativeReleaseNeeded } from '../scripts/native-release-needed.mjs';

const runtime = 'a'.repeat(40);
test('JavaScript-only pushes reuse the successfully published native runtime', () => {
  assert.equal(nativeReleaseNeeded(runtime, { runtimeVersion: runtime }), false);
});
test('new native dependencies require a binary even after a failed preceding push', () => {
  assert.equal(nativeReleaseNeeded('b'.repeat(40), { runtimeVersion: runtime }), true);
});
test('manual releases can rebuild an unchanged native runtime', () => {
  assert.equal(nativeReleaseNeeded(runtime, { runtimeVersion: runtime }, true), true);
});
test('missing publication state bootstraps a binary instead of assuming compatibility', () => {
  assert.equal(nativeReleaseNeeded(runtime, {}), true);
});
test('invalid fingerprint cannot suppress a native release', () => {
  assert.throws(() => nativeReleaseNeeded(undefined, {}));
  assert.throws(() => nativeReleaseNeeded('gaute-native-5', {}));
});
