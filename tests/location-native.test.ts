import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';

function nativeLocation(location: object) {
  const code = transformSync(readFileSync('src/lib/location.ts', 'utf8'), {
    loader: 'ts',
    format: 'cjs',
  }).code;
  const module = {
    exports: {} as {
      getPositionIfGranted: () => Promise<any>;
      getPosition: () => Promise<any>;
      getPriceCheckInPosition: () => Promise<any>;
    },
  };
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
  const timestamp = Date.now();
  const location = nativeLocation({
    getForegroundPermissionsAsync: async () => ({
      status: 'granted',
      ios: { accuracy: 'reduced' },
    }),
    getLastKnownPositionAsync: async (options: { maxAge: number; requiredAccuracy: number }) => {
      assert.ok(options.maxAge <= 300000);
      assert.ok(options.requiredAccuracy >= coords.accuracy);
      return { coords, timestamp };
    },
    getCurrentPositionAsync: () => assert.fail('A valid approximate cache is sufficient'),
  });
  assert.deepEqual(await location.getPositionIfGranted(), {
    ...coords,
    timestamp,
    approximate: true,
  });
});

test('native startup uses low-power accuracy and ignores stale or unusably broad fixes', async () => {
  for (const [age, accuracy, valid] of [
    [0, 5000, true],
    [600000, 5000, false],
    [0, 100000, false],
  ] as const) {
    const coords = { latitude: 55.68, longitude: 12.56, accuracy };
    const timestamp = Date.now() - age;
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
        return { coords, timestamp };
      },
    });
    assert.deepEqual(
      await location.getPositionIfGranted(),
      valid ? { ...coords, timestamp, approximate: false } : null,
    );
  }
});

test('an explicit approximate grant uses a cached area without escalating permission or activating GPS', async () => {
  for (const details of [{ ios: { accuracy: 'reduced' } }, { android: { accuracy: 'coarse' } }]) {
    const timestamp = Date.now();
    const location = nativeLocation({
      getForegroundPermissionsAsync: async () => ({ status: 'granted', ...details }),
      requestForegroundPermissionsAsync: () => assert.fail('Do not escalate an existing grant'),
      getLastKnownPositionAsync: async () => ({
        coords: { latitude: 59.91, longitude: 10.75, accuracy: 5000 },
        timestamp,
      }),
      getCurrentPositionAsync: () => assert.fail('An approximate cached fix is sufficient'),
    });
    assert.deepEqual(await location.getPosition(), {
      latitude: 59.91,
      longitude: 10.75,
      accuracy: 5000,
      approximate: true,
      timestamp,
    });
  }
});

test('price check-ins request a new high-accuracy fix instead of a browse cache', async () => {
  const fix = { coords: { latitude: 59.91, longitude: 10.75, accuracy: 8 }, timestamp: Date.now() };
  const location = nativeLocation({
    Accuracy: { High: 4 },
    getForegroundPermissionsAsync: async () => ({ status: 'granted' }),
    getLastKnownPositionAsync: () => assert.fail('Check-ins must not use cached fixes'),
    getCurrentPositionAsync: async (options: object) => {
      assert.deepEqual(options, { accuracy: 4, mayShowUserSettingsDialog: false });
      return fix;
    },
  });
  assert.deepEqual(await location.getPriceCheckInPosition(), {
    ...fix.coords,
    timestamp: fix.timestamp,
    approximate: false,
  });
});
