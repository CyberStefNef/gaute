import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { transformSync } from 'esbuild';
import type { Marker } from 'maplibre-gl';
import { reconcileWebMarkers, type WebMapMarkers } from '../src/lib/web-map-markers';

test('web maps retain worldwide terrain beneath regional detail when zoomed out', () => {
  const module = { exports: {} as any };
  let options: any;
  const original = {
    version: 8,
    sources: { overview: { type: 'vector', url: 'pmtiles://saved-overview' } },
    layers: [
      { id: 'background', type: 'background' },
      {
        id: 'overview-earth',
        type: 'fill',
        source: 'overview',
        'source-layer': 'earth',
        maxzoom: 9,
      },
      {
        id: 'overview-water',
        type: 'fill',
        source: 'overview',
        'source-layer': 'water',
        maxzoom: 9,
      },
      { id: 'overview-labels', type: 'symbol', source: 'overview' },
    ],
  };
  const mocks: Record<string, unknown> = {
    react: {},
    'maplibre-gl': {
      Map: class {
        constructor(value: unknown) {
          options = value;
        }
      },
      setWorkerUrl() {},
      getVersion: () => 'test',
      addProtocol() {},
    },
    'maplibre-gl/dist/maplibre-gl.css': {},
    pmtiles: { Protocol: class {} },
    './map-download-schema': { mapIds: () => [] },
    './offline-maps': { offlineMaps: { subscribe() {} } },
    './map-theme': { createMapStyle: () => original },
  };
  vm.runInNewContext(
    transformSync(readFileSync('src/lib/web-map.web.ts', 'utf8'), { loader: 'ts', format: 'cjs' })
      .code,
    {
      module,
      exports: module.exports,
      require: (name: string) => {
        assert.ok(name in mocks, name);
        return mocks[name];
      },
    },
  );
  module.exports.createWebMap({}, false);
  const style = JSON.parse(JSON.stringify(options.style));
  assert.deepEqual(style.sources['__world-overview'], {
    type: 'vector',
    tiles: ['pmtiles://saved-overview/{z}/{x}/{y}'],
    minzoom: 0,
    maxzoom: 0,
  });
  assert.deepEqual(style.sources.overview, original.sources.overview);
  assert.deepEqual(
    style.layers.map((layer: any) => layer.id),
    [
      'background',
      '__world-overview-overview-earth',
      '__world-overview-overview-water',
      'overview-earth',
      'overview-water',
      'overview-labels',
    ],
  );
  assert.equal(style.layers[1].source, '__world-overview');
  assert.equal(style.layers[1].maxzoom, 9);
  assert.deepEqual(Object.keys(original.sources), ['overview'], 'shared/native style is unchanged');
});

test('custom map buttons share one geographic origin instead of stacking in document flow', () => {
  const mounted: unknown[] = [];
  const version = createRequire(import.meta.url)('maplibre-gl/package.json').version;
  let workerURL = '';
  const listeners = new Map<string, (event: { stopPropagation: () => void }) => void>();
  const element = {
    style: { position: 'relative', top: '', left: '', zIndex: '' },
    addEventListener: (name: string, listener: (event: { stopPropagation: () => void }) => void) =>
      listeners.set(name, listener),
  };
  const module = { exports: {} as any };
  const mocks: Record<string, unknown> = {
    react: {},
    'maplibre-gl': {
      Marker: class {
        position?: number[];
        constructor(public options: unknown) {}
        setLngLat(position: number[]) {
          this.position = position;
          return this;
        }
        addTo(map: unknown) {
          mounted.push({ map, position: this.position, options: this.options });
          return this;
        }
      },
      addProtocol() {},
      setWorkerUrl: (url: string) => {
        workerURL = url;
      },
      getVersion: () => version,
    },
    'maplibre-gl/dist/maplibre-gl.css': {},
    pmtiles: { Protocol: class {} },
    './map-download-schema': { mapIds: () => [] },
    './offline-maps': { offlineMaps: { subscribe() {} } },
    './map-theme': {},
  };
  vm.runInNewContext(
    transformSync(readFileSync('src/lib/web-map.web.ts', 'utf8'), { loader: 'ts', format: 'cjs' })
      .code,
    {
      module,
      exports: module.exports,
      require: (name: string) => {
        assert.ok(name in mocks, name);
        return mocks[name];
      },
    },
  );
  assert.equal(workerURL, `/maplibre-worker.mjs?v=${version}`);
  module.exports.addWebMarker('map', element, 59.91, 10.75, 1000);
  assert.equal(element.style.position, 'absolute');
  assert.equal(element.style.top, '0px');
  assert.equal(element.style.left, '0px');
  assert.equal(element.style.zIndex, '1000');
  assert.deepEqual(JSON.parse(JSON.stringify(mounted[0])), {
    map: 'map',
    position: [10.75, 59.91],
    options: { element: { style: element.style }, subpixelPositioning: true },
  });
  let dismiss = true;
  listeners.get('click')!({
    stopPropagation: () => {
      dismiss = false;
    },
  });
  assert.equal(dismiss, false, 'choosing a bubble must not dismiss it through the map click');
});

test('pan and equal-price refresh retain existing markers and only retire changed clusters', () => {
  const removed: string[] = [];
  const made: string[] = [];
  const spec = (id: string, revision: string) => ({
    id,
    revision,
    create: () => {
      made.push(id + ':' + revision);
      return { remove: () => removed.push(id + ':' + revision) } as unknown as Marker;
    },
  });
  let markers: WebMapMarkers = new Map();
  markers = reconcileWebMarkers(markers, [spec('one', 'old'), spec('two', 'old')]);
  const stable = markers.get('one');
  markers = reconcileWebMarkers(markers, [spec('two', 'old'), spec('one', 'old')]);
  assert.equal(markers.get('one'), stable);
  assert.equal(made.length, 2);
  assert.deepEqual(removed, []);
  markers = reconcileWebMarkers(markers, [spec('one', 'old'), spec('two', 'new')]);
  assert.equal(markers.get('one'), stable);
  assert.deepEqual(removed, ['two:old']);
  assert.deepEqual(made, ['one:old', 'two:old', 'two:new']);
  markers = reconcileWebMarkers(markers, [spec('two', 'new')]);
  assert.deepEqual(removed, ['two:old', 'one:old']);
  reconcileWebMarkers(markers, []);
  assert.deepEqual(removed, ['two:old', 'one:old', 'two:new']);
});
