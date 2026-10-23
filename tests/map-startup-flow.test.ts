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
function launch(
  options: { saved?: unknown; savedPending?: Promise<unknown>; automatic?: boolean } = {},
) {
  const location = deferred<{ latitude: number; longitude: number } | null>();
  const requests: { signal: AbortSignal }[] = [];
  const focuses: startup.MapFocus[] = [];
  const chosen: string[] = [];
  const writes: [string, unknown][] = [];
  const state: unknown[] = [];
  let effect!: () => (() => void) | undefined;
  let locationChecks = 0;
  const mocks: Record<string, unknown> = {
    react: {
      useMemo: (make: () => unknown) => make(),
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
    './use-cities-revision': { useCitiesRevision: () => 0 },
    './map-startup': startup,
    './storage': {
      readState: async (key: string) =>
        key === 'map-view' ? (options.savedPending ?? options.saved ?? null) : null,
      writeState: async (key: string, value: unknown) => {
        writes.push([key, value]);
      },
    },
  };
  const module = {
    exports: {} as {
      useMapStartup: (props: object) => {
        loaded: boolean;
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
      throw new Error('Startup must not contact an IP geolocation service');
    },
  );
  const hook = module.exports.useMapStartup({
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
test('startup restores a viewport immediately without network geolocation', async (t) => {
  const view = { ...cities.CITIES.gothenburg.center, zoom: 15 };
  const app = launch({ saved: view });
  t.after(() => app.close?.());
  await flush();
  assert.deepEqual(app.state, [view]);
  assert.equal(app.requests.length, 0);
  assert.equal(app.locationChecks, 1);
  app.location.resolve(cities.CITIES.copenhagen.center);
  await flush();
  assert.deepEqual(app.chosen, ['copenhagen']);
});

test('fresh startup makes no IP request and never saves an untouched overview', async (t) => {
  const app = launch();
  t.after(() => app.close?.());
  await flush();
  assert.deepEqual(app.state, [null]);
  app.hook.rememberView({ ...cities.CITIES.oslo.center, zoom: 6 });
  await flush();
  assert.deepEqual(app.writes, []);
  app.location.resolve(null);
  await flush();
  assert.deepEqual(app.focuses, []);
  assert.equal(app.requests.length, 0);
  app.hook.interact();
  app.hook.rememberView({ ...cities.CITIES.gothenburg.center, zoom: 14 });
  await flush();
  assert.deepEqual(app.writes, [['map-view', { ...cities.CITIES.gothenburg.center, zoom: 14 }]]);
});

test('manual interaction rejects a late location result without any network request', async (t) => {
  const app = launch();
  t.after(() => app.close?.());
  await flush();
  app.hook.interact();
  app.location.resolve(cities.CITIES.copenhagen.center);
  await flush();
  assert.deepEqual(app.focuses, []);
  assert.deepEqual(app.chosen, []);
  assert.equal(app.requests.length, 0);
});

test('permitted location chooses a supported city without a network hint', async (t) => {
  const app = launch();
  t.after(() => app.close?.());
  await flush();
  app.location.resolve(cities.CITIES.copenhagen.center);
  await flush();
  assert.deepEqual(app.chosen, ['copenhagen']);
  assert.equal(app.requests.length, 0);
});

test('deep links suppress automatic location and network requests', async (t) => {
  const app = launch({ automatic: false });
  t.after(() => app.close?.());
  await flush();
  assert.equal(app.locationChecks, 0);
  assert.equal(app.requests.length, 0);
  assert.deepEqual(app.state, [null]);
});

test('pending disk restoration never delays the map or permitted location, and cannot override it later', async (t) => {
  const saved = deferred<startup.MapView>();
  const app = launch({ savedPending: saved.promise });
  t.after(() => app.close?.());
  assert.equal(app.hook.loaded, true);
  assert.equal(app.locationChecks, 1);
  app.location.resolve(cities.CITIES.copenhagen.center);
  await flush();
  assert.deepEqual(app.chosen, ['copenhagen']);
  const accepted = [...app.focuses];
  const initialView = [...app.state];
  saved.resolve({ ...cities.CITIES.oslo.center, zoom: 15 });
  await flush();
  assert.deepEqual(app.focuses, accepted);
  assert.deepEqual(app.state, initialView);
});
