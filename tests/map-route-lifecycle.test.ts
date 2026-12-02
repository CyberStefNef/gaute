import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { queueMarkers } from '../src/lib/queue-route';
import { fitCamera } from '../src/lib/map-fit';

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
          slots[index] = typeof value === 'function' ? value(slots[index]) : value;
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
    jumpTo: (...arguments_: unknown[]) => moves.push(arguments_),
    scrollZoom: { enable() {}, disable() {} },
  };
  const camera = {
    fitBounds: (...arguments_: unknown[]) => moves.push(arguments_),
    jumpTo: (...arguments_: unknown[]) => moves.push(arguments_),
    easeTo: (...arguments_: unknown[]) => moves.push(arguments_),
  };
  const placed: { element: any; removed: boolean }[] = [];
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
    '@/lib/map-fit': { fitCamera },
    './map-zoom-controls': { MapZoomControls: 'Zoom' },
    './map-load-status': { MapLoadStatus: 'Status' },
    '@/lib/web-map.web': {
      createWebMap: () => webMap,
      addWebMarker: (_map: unknown, element: unknown) => {
        const marker = {
          element,
          removed: false,
          remove() {
            this.removed = true;
          },
        };
        placed.push(marker);
        return marker;
      },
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
    // Browsers report an observed element's first size straight away.
    class {
      changed: () => void;
      constructor(changed: () => void) {
        this.changed = changed;
      }
      observe() {
        this.changed();
      }
      disconnect() {}
    },
    { createElement: () => ({ style: {}, setAttribute() {} }) },
  );
  return {
    style,
    moves,
    placed,
    reloadStyle: () => listeners.get('style.load')?.forEach((listener) => listener()),
    render: (props: object) => {
      cursor = 0;
      const element = module.exports.default(props);
      for (const view of find(element, 'Camera')) view.props.ref.current = camera;
      for (const view of find(element, 'div'))
        if (view.props.ref)
          view.props.ref.current ??= { style: {}, clientWidth: 358, clientHeight: 224 };
      // The native map's frame is measured by layout.
      for (const view of find(element, 'View'))
        view.props.onLayout?.({ nativeEvent: { layout: { width: 358, height: 224 } } });
      const pending = effects;
      effects = [];
      pending.forEach((effect) => effect());
      return element;
    },
  };
}

const coordinates = [
  [13, 55.6],
  [13.01, 55.61],
];
const props = { label: 'Journey', coordinates, markers: [] };

test('web journey maps retain a panned camera until route coordinates change', () => {
  const app = load('journey-map.web');
  app.render(props);
  assert.equal(app.moves.length, 1);
  app.render({ ...props, label: 'Renamed', coordinates: coordinates.map((point) => [...point]) });
  assert.equal(app.moves.length, 1);
  app.reloadStyle();
  assert.equal(app.moves.length, 1);
  app.render({
    ...props,
    coordinates: [
      [13, 55.6],
      [13.02, 55.61],
    ],
  });
  assert.equal(app.moves.length, 2);
});

test('native journey maps wait for sources and fit once, retaining the camera on style updates', () => {
  const app = load('journey-map');
  assert.equal(find(app.render(props), 'Map').length, 0);
  assert.equal(app.moves.length, 0);
  app.style.sources.overview = { url: 'first-version' };
  const loaded = app.render(props);
  assert.equal(find(loaded, 'Map').length, 1);
  assert.equal(app.moves.length, 0);
  find(loaded, 'Map')[0].props.onDidFinishLoadingStyle();
  app.render(props);
  assert.equal(app.moves.length, 1);
  app.style.sources.overview = { url: 'new-version' };
  const refreshed = app.render(props);
  find(refreshed, 'Map')[0].props.onDidFinishLoadingStyle();
  app.render(props);
  assert.equal(app.moves.length, 1);
  app.render({ ...props, label: 'Renamed', coordinates: coordinates.map((point) => [...point]) });
  assert.equal(app.moves.length, 1);
  app.render({
    ...props,
    coordinates: [
      [13, 55.6],
      [13.02, 55.61],
    ],
  });
  assert.equal(app.moves.length, 2);
});

test('web journey marker callbacks stay current without replacing DOM buttons', () => {
  const app = load('journey-map.web');
  const calls: string[] = [];
  const marker = {
    id: 'stop',
    latitude: 55.6,
    longitude: 13,
    label: '1',
    description: 'Stop',
    kind: 'stop',
    onPress: () => calls.push('old'),
  };
  app.render({ ...props, markers: [marker] });
  assert.equal(app.placed.length, 1);
  app.render({ ...props, markers: [{ ...marker, onPress: () => calls.push('new') }] });
  assert.equal(app.placed.length, 1);
  app.placed[0].element.onclick();
  assert.deepEqual(calls, ['new']);
});
