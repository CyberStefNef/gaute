import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { mapIds, parseMapManifest } from '../src/lib/map-download-schema';
import { selectedMapAsset, selectedMapResources, type SavedMaps } from '../src/lib/map-downloads';

test('map styles use new published archives and retain offline archives outside the current manifest', () => {
  const file = (name: string) => ({
    path: `releases/published/${name}`,
    bytes: 10,
    sha256: 'a'.repeat(64),
  });
  const manifest = parseMapManifest({
    version: 'published',
    createdAt: '2026-10-22',
    resources: file('resources.zip'),
    overview: file('overview.pmtiles'),
    cities: { 'server-city-7': file('server-city-7.pmtiles') },
  });
  const state: SavedMaps = {
    manifest,
    cities: { 'offline-city-8': file('offline-city-8.pmtiles') },
  };
  const module = { exports: {} as any };
  const layers = [{ id: 'roads', type: 'line', 'source-layer': 'roads' }];
  const mocks: Record<string, unknown> = {
    react: {},
    './map-download-schema': { mapIds },
    './map-downloads': { selectedMapAsset, selectedMapResources },
    './offline-maps': { offlineMaps: { getSnapshot: () => state } },
    './map-layers.json': { light: layers, dark: layers },
    './map-files': {
      mapFiles: {
        resourcesURL: () => 'https://gaute.beer/maps/resources',
        sourceURL: (asset: { path: string }, installed: boolean) =>
          (installed ? 'local:' : 'remote:') + asset.path,
      },
    },
  };
  const code = transformSync(readFileSync('src/lib/map-theme.ts', 'utf8'), {
    loader: 'ts',
    format: 'cjs',
  }).code;
  new Function('require', 'module', 'exports', code)(
    (name: string) => {
      assert.ok(name in mocks, name);
      return mocks[name];
    },
    module,
    module.exports,
  );
  const style = module.exports.createMapStyle(false, state);
  assert.deepEqual(Object.keys(style.sources), ['overview', 'server-city-7', 'offline-city-8']);
  assert.equal(
    style.sources['server-city-7'].url,
    'remote:releases/published/server-city-7.pmtiles',
  );
  assert.equal(
    style.sources['offline-city-8'].url,
    'local:releases/published/offline-city-8.pmtiles',
  );
  assert.ok(style.layers.some((layer: { id: string }) => layer.id === 'server-city-7-roads'));
});
