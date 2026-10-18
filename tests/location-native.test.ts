import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';

function nativeLocation(location: object) {
  const code = transformSync(readFileSync('src/lib/location.ts', 'utf8'), {
    loader: 'ts',
    format: 'cjs',
  }).code;
  const module = { exports: {} as { getPositionIfGranted: () => Promise<unknown> } };
  new Function('require', 'module', 'exports', code)(
    (id: string) => {
      assert.equal(id, 'expo-location');
      return location;
    },
    module,
    module.exports,
  );
  return module.exports;
}

test('native startup checks an existing grant without asking for location permission', async () => {
  for (const status of ['denied', 'undetermined']) {
    const location = nativeLocation({
      getForegroundPermissionsAsync: async () => ({ status }),
      requestForegroundPermissionsAsync: () => assert.fail('Startup must never prompt'),
      getCurrentPositionAsync: () => assert.fail('No location access without a grant'),
    });
    assert.equal(await location.getPositionIfGranted(), null);
  }
});

test('native startup accepts a recent approximate cached position without activating GPS', async () => {
  const coords = { latitude: 57.7, longitude: 11.96, accuracy: 10000 };
  const location = nativeLocation({
    getForegroundPermissionsAsync: async () => ({ status: 'granted' }),
    getLastKnownPositionAsync: async (options: { maxAge: number; requiredAccuracy: number }) => {
      assert.ok(options.maxAge <= 300000);
      assert.ok(options.requiredAccuracy >= coords.accuracy);
      return { coords, timestamp: Date.now() };
    },
    getCurrentPositionAsync: () => assert.fail('A valid approximate cache is sufficient'),
  });
  assert.deepEqual(await location.getPositionIfGranted(), coords);
});

test('native startup uses low-power accuracy and ignores stale or unusably broad fixes', async () => {
  for (const [age, accuracy, valid] of [
    [0, 5000, true],
    [600000, 5000, false],
    [0, 100000, false],
  ] as const) {
    const coords = { latitude: 55.68, longitude: 12.56, accuracy };
    const location = nativeLocation({
      Accuracy: { Low: 2 },
      getForegroundPermissionsAsync: async () => ({ status: 'granted' }),
      getLastKnownPositionAsync: async () => null,
      getCurrentPositionAsync: async (options: {
        accuracy: number;
        mayShowUserSettingsDialog: boolean;
      }) => {
        assert.equal(options.accuracy, 2);
        assert.equal(options.mayShowUserSettingsDialog, false);
        return { coords, timestamp: Date.now() - age };
      },
    });
    assert.deepEqual(await location.getPositionIfGranted(), valid ? coords : null);
  }
});
