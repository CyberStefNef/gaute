import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { optionalCamera } = createRequire(import.meta.url)('../scripts/with-optional-camera.cjs');
test('optional QR scanning never filters Play devices by camera or autofocus', () => {
  const manifest = {
    manifest: {
      application: [],
      'uses-feature': [
        { $: { 'android:name': 'android.hardware.camera', 'android:required': 'true' } },
      ],
    },
  };
  optionalCamera(manifest);
  for (const name of [
    'android.hardware.camera',
    'android.hardware.camera.autofocus',
    'android.hardware.camera.any',
  ]) {
    assert.equal(
      manifest.manifest['uses-feature'].find((feature) => feature.$['android:name'] === name)?.$[
        'android:required'
      ],
      'false',
    );
  }
  const first = structuredClone(manifest);
  optionalCamera(manifest);
  assert.deepEqual(manifest, first);
});
