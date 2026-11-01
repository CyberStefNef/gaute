import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getPosition,
  getPositionIfGranted,
  getPriceCheckInPosition,
} from '../src/lib/location.web';

function browser(value: object) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value });
  return () => {
    if (original) Object.defineProperty(globalThis, 'navigator', original);
    else Reflect.deleteProperty(globalThis, 'navigator');
  };
}

test('restoring location never prompts users who have not granted access', async () => {
  let requests = 0;
  for (const state of ['prompt', 'denied']) {
    const restore = browser({
      permissions: { query: async () => ({ state }) },
      geolocation: { getCurrentPosition: () => requests++ },
    });
    try {
      assert.equal(await getPositionIfGranted(), null);
    } finally {
      restore();
    }
  }
  assert.equal(requests, 0);
});

test('an existing grant restores a fresh fix and concurrent requests share it', async () => {
  let requests = 0;
  let success!: PositionCallback;
  const restore = browser({
    permissions: { query: async () => ({ state: 'granted' }) },
    geolocation: {
      getCurrentPosition: (callback: PositionCallback, _: unknown, options: PositionOptions) => {
        requests++;
        success = callback;
        assert.equal(options.maximumAge, 60000);
        assert.equal(options.timeout, 15000);
      },
    },
  });
  try {
    const automatic = getPositionIfGranted();
    await Promise.resolve();
    await Promise.resolve();
    const manual = getPosition();
    success({ coords: { latitude: 59.91, longitude: 10.75 } } as GeolocationPosition);
    assert.deepEqual(await automatic, {
      latitude: 59.91,
      longitude: 10.75,
      accuracy: null,
      timestamp: undefined,
    });
    assert.deepEqual(await manual, await automatic);
    assert.equal(requests, 1);
  } finally {
    restore();
  }
});

test('manual location works without the Permissions API and retries after denial', async () => {
  let denied = true;
  const restore = browser({
    geolocation: {
      getCurrentPosition: (success: PositionCallback, failure: PositionErrorCallback) => {
        if (denied) failure({ code: 1 } as GeolocationPositionError);
        else success({ coords: { latitude: 60, longitude: 11 } } as GeolocationPosition);
      },
    },
  });
  try {
    assert.equal(await getPositionIfGranted(), null);
    await assert.rejects(getPosition(), /Allow location/);
    denied = false;
    assert.deepEqual(await getPosition(), {
      latitude: 60,
      longitude: 11,
      accuracy: null,
      timestamp: undefined,
    });
  } finally {
    restore();
  }
});

test('GPS timeout becomes a retryable user message', async () => {
  const restore = browser({
    geolocation: {
      getCurrentPosition: (_: unknown, failure: PositionErrorCallback) =>
        failure({ code: 3 } as GeolocationPositionError),
    },
  });
  try {
    await assert.rejects(getPosition(), /Location timed out/);
  } finally {
    restore();
  }
});

test('web price check-ins require an uncached precise fix with a bounded wait', async () => {
  const fix = { coords: { latitude: 59.91, longitude: 10.75, accuracy: 8 }, timestamp: Date.now() };
  const restore = browser({
    geolocation: {
      getCurrentPosition: (success: PositionCallback, _: unknown, options: PositionOptions) => {
        assert.deepEqual(options, { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 });
        success(fix as GeolocationPosition);
      },
    },
  });
  try {
    assert.deepEqual(await getPriceCheckInPosition(), { ...fix.coords, timestamp: fix.timestamp });
  } finally {
    restore();
  }
});
