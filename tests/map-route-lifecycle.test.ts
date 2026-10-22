import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { queueMarkers } from '../src/lib/queue-route';

type Element = { type: string; props: Record<string, any>; children: unknown[] };
function find(node: any, type: string): Element[] {
  if (!node) return [];
  if (Array.isArray(node)) return node.flatMap((child) => find(child, type));
  return [...(node.type === type ? [node] : []), ...find(node.children, type)];
}
function load(name: string) {
  const slots: any[] = [];
  let cursor = 0;
  let effects: (() => void)[] = [];
  const changed = (before: unknown[] | undefined, after: unknown[]) =>
    !before || before.length !== after.length || before.some((value, i) => value !== after[i]);
  const react = {
    createElement: (type: string, props: object | null, ...children: unknown[]) => ({
      type,
      props: props ?? {},
      children,
    }),
    useState: (initial: unknown) => {
      const index = cursor++;
      if (!(index in slots)) slots[index] = initial;
      return [
        slots[index],
        (value: unknown) => {
          slots[index] = value;
        },
      ];
    },
    useRef: (initial: unknown) => {
      const index = cursor++;
      return (slots[index] ??= { current: initial });
    },
    useCallback: (callback: unknown, dependencies: unknown[]) => {
      const index = cursor++;
      if (!slots[index] || changed(slots[index].dependencies, dependencies))
        slots[index] = { callback, dependencies };
      return slots[index].callback;
    },
    useEffect: (callback: () => void, dependencies: unknown[]) => {
      const index = cursor++;
      if (changed(slots[index], dependencies)) effects.push(callback);
      slots[index] = dependencies;
    },
  };
  const style = { sources: {} as Record<string, unknown> };
  const moves: unknown[] = [];
  const listeners = new Map<string, Set<() => void>>();
  const webMap = {
    on: (name: string, listener: () => void) => {
      const group = listeners.get(name) ?? new Set();
      group.add(listener);
      listeners.set(name, group);
    },
    off: (name: string, listener: () => void) => listeners.get(name)?.delete(listener),
    resize() {},
    remove() {},
    isStyleLoaded: () => true,
    scrollZoom: { enable() {}, disable() {} },
  };
  const camera = {
    fitBounds: (...arguments_: unknown[]) => moves.push(arguments_),
    jumpTo: (...arguments_: unknown[]) => moves.push(arguments_),
  };
  const mocks: Record<string, unknown> = {
    react,
    'react-native': { View: 'View', Text: 'Text', StyleSheet: { absoluteFill: {} } },
    '@maplibre/maplibre-react-native': {
      Map: 'Map',
      Camera: 'Camera',
      GeoJSONSource: 'Source',
      Layer: 'Layer',
      Marker: 'Marker',
    },
    '@/lib/language': { useTranslation: () => ({ t: (value: string) => value }) },
    '@/lib/appearance': { useAppTheme: () => ({ isDark: false }) },
    '@/lib/map-theme': { useOfflineMapStyle: () => style },
    '@/lib/routes': {
      cityForRoutePlace: () => ({ id: 'malmo' }),
      venuePlace: (venue: unknown) => venue,
    },
    '@/lib/queue-route': { queueMarkers },
    '@/components/map-zoom-controls': { MapZoomControls: 'Zoom' },
    './map-load-status': { MapLoadStatus: 'Status' },
    '@/lib/web-map.web': {
      createWebMap: () => webMap,
      addWebMarker: () => ({ remove() {} }),
      drawWalk() {},
      fitWebBounds: (_map: unknown, coordinates: unknown) => moves.push(coordinates),
      useWebMapStyle() {},
    },
    './web-map-zoom-controls.web': { useWebMapZoomControls: () => null },
  };
  const code = transformSync(readFileSync(`src/components/${name}.tsx`, 'utf8'), {
    loader: 'tsx',
    format: 'cjs',
    jsx: 'transform',
  }).code;
  const module = { exports: {} as any };
  new Function('require', 'module', 'exports', 'ResizeObserver', 'document', code)(
    (id: string) => {
      assert.ok(id in mocks, id);
      return mocks[id];
    },
    module,
    module.exports,
    class {
      observe() {}
      disconnect() {}
    },
    { createElement: () => ({ style: {}, setAttribute() {} }) },
  );
  return {
    style,
    moves,
    reloadStyle: () => listeners.get('style.load')?.forEach((listener) => listener()),
    render: (props: object) => {
      cursor = 0;
      const element = module.exports.default(props);
      for (const view of find(element, 'Camera')) view.props.ref.current = camera;
      for (const view of find(element, 'div'))
        if (view.props.ref) view.props.ref.current ??= { style: {} };
      const pending = effects;
      effects = [];
      pending.forEach((effect) => effect());
      return element;
    },
  };
}

test('web route metadata and archive updates keep a panned camera until route coordinates actually change', () => {
  const app = load('route-map.web');
  const start = { id: 'a', name: 'Start', latitude: 55.6, longitude: 13 };
  const end = { id: 'b', name: 'End', latitude: 55.61, longitude: 13.01 };
  const props = { start, end, onStop: () => {} };
  app.render(props);
  assert.equal(app.moves.length, 1);
  app.render({ ...props, start: { ...start, name: 'Renamed City' }, end: { ...end } });
  assert.equal(app.moves.length, 1);
  app.reloadStyle();
  assert.equal(app.moves.length, 1);
  app.render({ ...props, end: { ...end, longitude: 13.02 } });
  assert.equal(app.moves.length, 2);
});

for (const name of ['route-map', 'queue-route-map']) {
  test(`${name} waits for real style sources and fits once without resetting a panned camera on map updates`, () => {
    const app = load(name);
    const start = { id: 'a', name: 'Start', latitude: 55.6, longitude: 13 };
    const end = { id: 'b', name: 'End', latitude: 55.61, longitude: 13.01 };
    const visit = {
      key: 'one',
      venueId: 'a',
      name: 'Start',
      address: '',
      number: 1,
      latitude: start.latitude,
      longitude: start.longitude,
      beers: [],
    };
    let props: any =
      name === 'route-map'
        ? { start, end, onStop: () => {} }
        : { visits: [visit], onVisit: () => {} };
    assert.equal(find(app.render(props), 'Map').length, 0);
    assert.equal(app.moves.length, 0);
    app.style.sources.overview = { url: 'first-version' };
    const loaded = app.render(props);
    assert.equal(find(loaded, 'Map').length, 1);
    assert.equal(app.moves.length, 0);
    find(loaded, 'Map')[0].props.onDidFinishLoadingStyle();
    app.render(props);
    assert.equal(app.moves.length, 1);
    // A newer city archive or theme reload must retain the user's camera.
    app.style.sources.overview = { url: 'new-version' };
    const refreshed = app.render(props);
    find(refreshed, 'Map')[0].props.onDidFinishLoadingStyle();
    app.render(props);
    assert.equal(app.moves.length, 1);
    // Renaming a city/venue or changing completion has no route geometry effect.
    props =
      name === 'route-map'
        ? { ...props, start: { ...start, name: 'Renamed' }, end: { ...end } }
        : { ...props, visits: [{ ...visit, name: 'Renamed' }] };
    app.render(props);
    assert.equal(app.moves.length, 1);
    // An actual new destination still refits the camera.
    props =
      name === 'route-map'
        ? { ...props, end: { ...end, longitude: 13.02 } }
        : { ...props, visits: [{ ...visit, longitude: 13.02 }] };
    app.render(props);
    assert.equal(app.moves.length, 2);
  });
}
