import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import * as cities from '../src/lib/cities';

test('companion terrain uses an installed overlapping city offline and covers boundary tiles for new small cities', async () => {
  const previous = cities.CITY_IDS.map((id) => cities.CITIES[id]);
  const state = {
    online: false,
    manifest: { version: 'old' },
    cities: { malmo: {} } as Record<string, unknown>,
  };
  const requested: string[] = [];
  const mocks: Record<string, unknown> = {
    '@gaute/companion-engine/terrain': {
      VectorTerrainProvider: class {
        constructor(public options: any) {}
      },
    },
    './cities': cities,
    './offline-maps': {
      offlineMaps: {
        getSnapshot: () => state,
        archive: (id: string) => ({
          getZxy: async () => {
            requested.push(id);
            return { data: new Uint8Array([1, 2, 3]).buffer };
          },
        }),
      },
    },
  };
  const code = transformSync(readFileSync('src/lib/gaute-terrain.ts', 'utf8'), {
    loader: 'ts',
    format: 'cjs',
  }).code;
  const module = { exports: {} as any };
  new Function('require', 'module', 'exports', code)(
    (id: string) => {
      assert.ok(id in mocks, id);
      return mocks[id];
    },
    module,
    module.exports,
  );
  const provider = module.exports.gauteTerrain.options;
  const signal = new AbortController().signal;
  try {
    const z = 14,
      n = 2 ** z;
    const x = Math.floor(((13.17 + 180) / 360) * n);
    const y = Math.floor(((1 - Math.asinh(Math.tan((55.64 * Math.PI) / 180)) / Math.PI) / 2) * n);
    assert.deepEqual(await provider.tile(z, x, y, signal), new Uint8Array([1, 2, 3]));
    assert.deepEqual(
      requested,
      ['malmo'],
      'an unavailable nearer Lund archive cannot hide the saved Malmö terrain',
    );
    const offlineKey = provider.sourceKey();
    state.online = true;
    assert.notEqual(provider.sourceKey(), offlineKey);
    state.online = false;
    const west = (549 / 1024) * 360 - 180;
    const latitude = (Math.atan(Math.sinh(Math.PI * (1 - (2 * 320.5) / 1024))) * 180) / Math.PI;
    const city: cities.City = {
      ...cities.BOOTSTRAP_CITIES.oslo,
      id: 'small-city-7',
      name: 'Small City',
      localName: 'Small City',
      center: { latitude, longitude: west + 0.001 },
      bounds: [west + 0.0005, latitude - 0.001, west + 0.0015, latitude + 0.001],
    };
    cities.installCatalogueCities({ cities: [city] });
    state.cities = { [city.id]: {} };
    requested.length = 0;
    assert.deepEqual(await provider.tile(10, 549, 320, signal), new Uint8Array([1, 2, 3]));
    assert.deepEqual(
      requested,
      ['small-city-7'],
      'tile intersection must work even when its centre is over 0.1° outside the city',
    );
    state.cities = {};
    requested.length = 0;
    assert.equal(await provider.tile(10, 549, 320, signal), undefined);
    assert.deepEqual(requested, [], 'offline terrain never requests an uninstalled remote archive');
  } finally {
    cities.installCatalogueCities({ cities: previous });
  }
});
