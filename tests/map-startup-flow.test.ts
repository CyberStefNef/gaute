import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import * as startup from '../src/lib/map-startup';
import * as cities from '../src/lib/cities';

const code = transformSync(readFileSync('src/lib/use-map-startup.ts', 'utf8'), {
  loader: 'ts',
  format: 'cjs',
}).code;
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function launch(options: { saved?: unknown; automatic?: boolean } = {}) {
  const location = deferred<{ latitude: number; longitude: number } | null>();
  const network = deferred<unknown>();
  const requests: { signal: AbortSignal }[] = [];
  const focuses: startup.MapFocus[] = [];
  const chosen: string[] = [];
  const writes: [string, unknown][] = [];
  const state: unknown[] = [];
  let effect!: () => (() => void) | undefined;
  let locationChecks = 0;
  const mocks: Record<string, unknown> = {
    react: {
      useCallback: (fn: unknown) => fn,
      useRef: (current: unknown) => ({ current }),
      useState: (initial: unknown) => {
        const index = state.push(initial) - 1;
        return [
          initial,
          (value: unknown) => {
            state[index] = value;
          },
        ];
      },
      useEffect: (fn: typeof effect) => {
        effect = fn;
      },
    },
    './location': {
      getPositionIfGranted: () => {
        locationChecks++;
        return location.promise;
      },
    },
    './cities': cities,
    './map-startup': startup,
    './storage': {
      readState: async (key: string) => (key === 'map-view' ? (options.saved ?? null) : null),
      writeState: async (key: string, value: unknown) => {
        writes.push([key, value]);
      },
    },
  };
  const module = {
    exports: {} as {
      useMapStartup: (props: object) => {
        interact: () => void;
        rememberView: (view: startup.MapView) => void;
      };
    },
  };
  new Function('require', 'module', 'exports', 'fetch', code)(
    (id: string) => {
      assert.ok(id in mocks, `Unexpected import: ${id}`);
      return mocks[id];
    },
    module,
    module.exports,
    (_url: string, init: { signal: AbortSignal }) => {
      requests.push(init);
      return network.promise.then((value) => ({ ok: true, json: async () => value }));
    },
  );
  const hook = module.exports.useMapStartup({
    ready: true,
    automatic: options.automatic ?? true,
    setCity: (city: string) => chosen.push(city),
    setFocus: (focus: startup.MapFocus) => focuses.push(focus),
    setPosition: () => {},
  });
  const close = effect();
  return {
    hook,
    state,
    location,
    network,
    requests,
    focuses,
    chosen,
    writes,
    close,
    get locationChecks() {
      return locationChecks;
    },
  };
}
const hint = (city: cities.CityId) => ({
  success: true,
  ...cities.CITIES[city].center,
  country_code: { oslo: 'NO', gothenburg: 'SE', copenhagen: 'DK' }[city],
});

test('startup restores a viewport immediately and skips the network hint', async (t) => {
  const view = { ...cities.CITIES.gothenburg.center, zoom: 15 };
  const app = launch({ saved: view });
  t.after(() => app.close?.());
  await flush();
  assert.deepEqual(app.state, [true, view]);
  assert.equal(app.requests.length, 0);
  assert.equal(app.locationChecks, 1);
  app.location.resolve(cities.CITIES.copenhagen.center);
  await flush();
  assert.deepEqual(app.chosen, ['copenhagen']);
});

test('fresh startup renders before an IP hint and never saves an untouched overview', async (t) => {
  const app = launch();
  t.after(() => app.close?.());
  await flush();
  assert.deepEqual(app.state, [true, null]);
  app.hook.rememberView({ ...cities.CITIES.oslo.center, zoom: 6 });
  await flush();
  assert.deepEqual(app.writes, []);
  app.location.resolve(null);
  app.network.resolve(hint('gothenburg'));
  await flush();
  assert.deepEqual(app.focuses, [startup.cityMapView('gothenburg')]);
  app.hook.interact();
  app.hook.rememberView({ ...cities.CITIES.gothenburg.center, zoom: 14 });
  await flush();
  assert.deepEqual(app.writes, [['map-view', { ...cities.CITIES.gothenburg.center, zoom: 14 }]]);
});

test('interacting cancels the IP request and rejects both late network and location results', async (t) => {
  const app = launch();
  t.after(() => app.close?.());
  await flush();
  app.hook.interact();
  assert.equal(app.requests[0].signal.aborted, true);
  app.network.resolve(hint('oslo'));
  app.location.resolve(cities.CITIES.copenhagen.center);
  await flush();
  assert.deepEqual(app.focuses, []);
  assert.deepEqual(app.chosen, []);
});

test('permitted location wins over an IP hint in either arrival order', async (t) => {
  for (const locationFirst of [true, false]) {
    const app = launch();
    t.after(() => app.close?.());
    await flush();
    if (locationFirst) {
      app.location.resolve(cities.CITIES.copenhagen.center);
      await flush();
    }
    app.network.resolve(hint('oslo'));
    await flush();
    if (!locationFirst) {
      app.location.resolve(cities.CITIES.copenhagen.center);
      await flush();
    }
    assert.equal(app.chosen.at(-1), 'copenhagen');
    assert.equal(app.requests[0].signal.aborted, true);
  }
});

test('unsupported or failed network hints leave the city overview usable', async (t) => {
  for (const response of [
    { success: false },
    { success: true, latitude: 59.33, longitude: 18.06, country_code: 'SE' },
  ]) {
    const app = launch();
    t.after(() => app.close?.());
    await flush();
    app.network.resolve(response);
    app.location.resolve(null);
    await flush();
    assert.deepEqual(app.state, [true, null]);
    assert.deepEqual(app.focuses, []);
  }
});

test('deep links suppress automatic location and network requests', async (t) => {
  const app = launch({ automatic: false });
  t.after(() => app.close?.());
  await flush();
  assert.equal(app.locationChecks, 0);
  assert.equal(app.requests.length, 0);
  assert.deepEqual(app.state, [true, null]);
});
