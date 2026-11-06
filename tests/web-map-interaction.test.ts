import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { transformSync } from 'esbuild';
import * as cityMarkerLayout from '../src/lib/city-marker-layout';
import * as mapStartup from '../src/lib/map-startup';
import * as mapMarkers from '../src/lib/map-markers';
import * as mapPoints from '../src/lib/map-points';
import * as cities from '../src/lib/cities';
import * as priceEstimates from '../src/lib/price-estimates';
import { createMapPriceFormatter } from '../src/lib/currency';
import { perHalf } from '../src/lib/domain';
import { offerTermsLabel } from '../src/lib/offer-terms';
import { reconcileWebMarkers } from '../src/lib/web-map-markers';
import { THEME } from '../src/lib/theme';

const code = transformSync(readFileSync('src/components/beer-map.web.tsx', 'utf8'), {
  loader: 'tsx',
  format: 'cjs',
  jsx: 'transform',
}).code;

class Element {
  style: Record<string, string> = {};
  children: Element[] = [];
  attributes: Record<string, string> = {};
  onclick?: () => void;
  clientWidth = 390;
  clientHeight = 700;
  appendChild(child: Element) {
    this.children.push(child);
  }
  setAttribute(name: string, value: string) {
    this.attributes[name] = value;
  }
  addEventListener() {}
  removeEventListener() {}
}

const point = (id: string, longitude = 10.75, price = 75): mapPoints.MapPoint => ({
  venue: { id, name: id, address: 'Oslo', latitude: 59.91, longitude, offers: [] },
  offer: {
    id,
    price,
    ml: 500,
    beer: 'Pils',
    currency: 'NOK',
    condition: 'regular',
    sourceKind: 'menu',
    checkedAt: '2026-10-22',
  },
});

const largeCluster = (separation = 0.001) => [
  point('cheap'),
  point('nearby', 10.75 + separation, 80),
  point('shared-a', 10.75 + separation, 81),
  point('shared-b', 10.75 + separation, 82),
];

// Execute the real component, effects, grouping and marker reconciliation. Only
// the browser/native boundary and React hook scheduling are replaced.
function harness(points: mapPoints.MapPoint[], zoom = 12, maxZoom = 22) {
  const slots: any[] = [];
  let cursor = 0,
    dirty = false;
  let pendingEffects: (() => void)[] = [];
  const root = new Element();
  const mounted: { element: Element; removed: boolean; remove: () => void }[] = [];
  const listeners = new Map<string, ((event?: any) => void)[]>();
  const flights: { center: [number, number]; zoom: number; duration: number }[] = [];
  const clusters: unknown[][] = [];
  const selected: string[] = [];
  const selectedCities: string[] = [];
  let dismissed = 0,
    interactions = 0;
  const restrictions = { dragRotate: 0, touchRotation: 0, touchPitch: 0, keyboardRotation: 0 };
  const map = {
    zoom,
    dragRotate: { disable: () => restrictions.dragRotate++ },
    touchZoomRotate: { disableRotation: () => restrictions.touchRotation++ },
    touchPitch: { disable: () => restrictions.touchPitch++ },
    keyboard: { disableRotation: () => restrictions.keyboardRotation++ },
    jumpTo: (view: { zoom: number }) => {
      map.zoom = view.zoom;
    },
    getZoom: () => map.zoom,
    getMaxZoom: () => maxZoom,
    getCenter: () => ({ lng: 10.75, lat: 59.91 }),
    getBounds: () => ({
      getWest: () => 10.7,
      getSouth: () => 59.8,
      getEast: () => 10.8,
      getNorth: () => 60,
    }),
    getContainer: () => root,
    queryRenderedFeatures: (_point: unknown, _options: unknown): GeoJSON.Feature[] => [],
    project: () => ({ x: 100, y: 100 }),
    on: (name: string, listener: (event?: any) => void) =>
      listeners.set(name, [...(listeners.get(name) ?? []), listener]),
    flyTo: (view: (typeof flights)[number]) => flights.push(view),
    resize() {},
    remove() {},
  };
  const props = {
    initialView: { latitude: 59.91, longitude: 10.75, zoom },
    points,
    onSelect: (id: string) => selected.push(id),
    onCluster: (venues: unknown[]) => clusters.push(venues),
    onDismiss: () => dismissed++,
    onInteraction: () => interactions++,
    onCitySelect: (id: string) => selectedCities.push(id),
  };
  const same = (a: unknown[] | undefined, b: unknown[] | undefined) =>
    a !== undefined &&
    b !== undefined &&
    a.length === b.length &&
    a.every((v, i) => Object.is(v, b[i]));
  const react = {
    createElement: (type: unknown, props: any, ...children: any[]) => ({ type, props, children }),
    useState: (initial: any) => {
      const index = cursor++;
      if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;
      return [
        slots[index],
        (update: any) => {
          const next = typeof update === 'function' ? update(slots[index]) : update;
          if (!Object.is(next, slots[index])) {
            slots[index] = next;
            dirty = true;
          }
        },
      ];
    },
    useRef: (initial: any) => (slots[cursor++] ??= { current: initial }),
    useCallback: (fn: unknown, dependencies?: unknown[]): unknown =>
      react.useMemo(() => fn, dependencies),
    useMemo: (read: () => unknown, dependencies?: unknown[]) => {
      const index = cursor++;
      if (!slots[index] || !same(slots[index].dependencies, dependencies))
        slots[index] = { value: read(), dependencies };
      return slots[index].value;
    },
    useEffect: (effect: () => (() => void) | void, dependencies?: unknown[]) => {
      const index = cursor++;
      if (slots[index] && same(slots[index].dependencies, dependencies)) return;
      pendingEffects.push(() => {
        slots[index]?.cleanup?.();
        slots[index] = { dependencies, cleanup: effect() };
      });
    },
  };
  const t = (text: string) => text;
  const price = (amount: number, currency: string) => ({ amount, currency });
  const mocks: Record<string, unknown> = {
    react,
    'react-native': { View: 'View', Text: 'Text' },
    '@/lib/city-marker-layout': cityMarkerLayout,
    '@/lib/map-startup': mapStartup,
    '@/lib/currency': { createMapPriceFormatter },
    '@/lib/location-accuracy': {},
    '@/lib/currency-context': { useCurrency: () => ({ price }) },
    '@/lib/map-markers': mapMarkers,
    '@/lib/language': { useTranslation: () => ({ t, number: String, locale: 'en' }) },
    '@/lib/appearance': { useAppTheme: () => ({ colors: THEME.light, isDark: false }) },
    '@/lib/web-map.web': {
      createWebMap: () => map,
      addWebMarker: (_map: unknown, element: Element) => {
        const marker = {
          element,
          removed: false,
          remove: () => (marker.removed = true),
          setOffset() {},
        };
        mounted.push(marker);
        return marker;
      },
      fitWebBounds() {},
      useWebMapStyle() {},
    },
    '@/lib/web-map-markers': { reconcileWebMarkers },
    './web-map-zoom-controls.web': { useWebMapZoomControls: () => null },
    './gaute-map-companion.web': { GauteMapCompanion: 'Companion' },
    '@/lib/domain': { perHalf },
    '@/lib/price-estimates': priceEstimates,
    '@/lib/offer-terms': { offerTermsLabel },
    '@/lib/cities': cities,
    '@/lib/use-cities-revision': { useCitiesRevision: () => cities.getCitiesRevision() },
    '@/lib/map-points': mapPoints,
  };
  const module = { exports: {} as any };
  vm.runInNewContext(code, {
    module,
    exports: module.exports,
    require: (name: string) => {
      assert.ok(name in mocks, name);
      return mocks[name];
    },
    document: { createElement: () => new Element() },
    ResizeObserver: class {
      observe() {}
      disconnect() {}
    },
  });
  const bindRoot = (node: any) => {
    if (!node) return;
    if (Array.isArray(node)) return node.forEach(bindRoot);
    if (node.type === 'div' && node.props.ref) node.props.ref.current = root;
    node.children?.forEach(bindRoot);
  };
  const render = () => {
    for (let attempt = 0; attempt < 10; attempt++) {
      cursor = 0;
      dirty = false;
      bindRoot(module.exports.default(props));
      const effects = pendingEffects;
      pendingEffects = [];
      effects.forEach((effect) => effect());
      if (!dirty) return;
    }
    assert.fail('web map effects must settle');
  };
  render();
  return {
    map,
    props,
    render,
    flights,
    clusters,
    selected,
    selectedCities,
    clickMap: () =>
      listeners.get('click')?.forEach((listener) => listener({ point: { x: 100, y: 100 } })),
    restrictions,
    dismissed: () => dismissed,
    interactions: () => interactions,
    markers: () => mounted.filter((marker) => !marker.removed),
    moveTo: (nextZoom: number) => {
      map.zoom = nextZoom;
      listeners.get('moveend')?.forEach((listener) => listener());
      render();
    },
  };
}

test('city buttons zoom immediately before prices load, independently of the parent callback', () => {
  const h = harness([], 6);
  assert.equal(h.markers().length, cities.CITY_IDS.length);
  const marker = h.markers().find(({ element }) => element.attributes['aria-label'] === 'Göteborg');
  assert.ok(marker);
  marker.element.onclick!();
  assert.deepEqual(h.selectedCities, ['gothenburg']);
  assert.equal(h.flights.length, 1);
  assert.deepEqual(Array.from(h.flights[0].center), [
    cities.CITIES.gothenburg.center.longitude,
    cities.CITIES.gothenburg.center.latitude,
  ]);
  assert.equal(h.flights[0].zoom, 12);
  assert.equal(h.dismissed(), 1);
  assert.equal(h.interactions(), 1);
});

test('supported base-map city labels zoom in, while ordinary map taps only dismiss the panel', () => {
  const h = harness([], 9);
  const { longitude, latitude } = cities.CITIES.oslo.center;
  h.map.queryRenderedFeatures = () => [
    {
      type: 'Feature',
      properties: { kind: 'locality', name: 'Oslo' },
      geometry: { type: 'Point', coordinates: [longitude, latitude] },
    },
  ];
  h.clickMap();
  assert.deepEqual(h.selectedCities, ['oslo']);
  assert.equal(h.flights[0].zoom, 12);
  h.map.queryRenderedFeatures = () => [];
  h.clickMap();
  assert.equal(h.flights.length, 1);
  assert.equal(h.dismissed(), 2);
  h.map.zoom = 14;
  h.map.queryRenderedFeatures = () => {
    throw Error('close map taps must not query labels');
  };
  h.clickMap();
  assert.equal(h.dismissed(), 3);
});

test('two- and three-place web bubbles open the complete list without moving the map', () => {
  for (const count of [2, 3]) {
    const points = largeCluster().slice(0, count);
    const h = harness(points);
    assert.equal(h.markers().length, 1);
    h.markers()[0].element.onclick!();
    assert.equal(h.flights.length, 0);
    assert.equal(h.dismissed(), 0);
    assert.equal(h.interactions(), 1);
    assert.deepEqual(
      Array.from(h.clusters[0]),
      points.map(({ venue }) => venue),
    );
    assert.equal(h.selected.length, 0);
  }
});

test('a dense web bubble with four places zooms straight to its first split without opening the venue picker', () => {
  const h = harness(largeCluster(0.0001));
  assert.equal(h.markers().length, 1);
  h.markers()[0].element.onclick!();
  assert.equal(h.flights.length, 1);
  assert.equal(h.flights[0].zoom, 19, 'two zoom levels would leave this street clustered');
  assert.deepEqual(Array.from(h.flights[0].center), [10.75005, 59.91]);
  assert.equal(h.dismissed(), 1, 'close the existing panel to expose the expanding map');
  assert.equal(h.interactions(), 1);
  assert.equal(h.clusters.length, 0);
  h.moveTo(h.flights[0].zoom);
  assert.equal(h.markers().length, 2, 'the target camera actually reveals the member venues');
  h.markers()[0].element.onclick!();
  assert.deepEqual(h.selected, ['cheap']);
});

test('shared premises and unexpandable web bubbles retain the complete venue picker', () => {
  for (const [separation, zoom, maxZoom] of [
    [0, 12, 22],
    [0.00001, 12, 22],
    [0.00001, 20, 22],
    [0.001, 12, 14],
  ]) {
    const points = largeCluster(separation);
    const h = harness(points, zoom, maxZoom);
    assert.equal(h.markers().length, 1);
    h.markers()[0].element.onclick!();
    assert.equal(h.flights.length, 0);
    assert.equal(h.dismissed(), 0);
    assert.equal(h.clusters.length, 1);
    assert.deepEqual(
      Array.from(h.clusters[0]),
      points.map(({ venue }) => venue),
    );
    assert.equal(h.selected.length, 0);
  }
});

test('retained web bubble buttons use the current map zoom when a camera move is still underway', () => {
  const h = harness(largeCluster());
  const original = h.markers()[0];
  h.moveTo(13);
  assert.equal(h.markers()[0], original, 'an unchanged cluster retains its DOM button');
  h.map.zoom = 18.4;
  original.element.onclick!();
  assert.equal(h.flights[0].zoom, 19, 'read the live camera rather than the cached marker render');
  assert.equal(h.clusters.length, 0);
});

test('changing the global price footprint replaces a cached web cluster click handler', () => {
  const points = largeCluster();
  const h = harness(points);
  const original = h.markers()[0];
  original.element.onclick!();
  assert.equal(h.flights[0].zoom, 15);
  h.props.points = [...points, point('wide-offscreen-price', 13, 99999999999)];
  h.render();
  assert.equal(h.markers().length, 1, 'the new price is outside the visible map');
  assert.notEqual(h.markers()[0], original, 'cluster footprint is part of the marker revision');
  assert.equal(original.removed, true);
  h.markers()[0].element.onclick!();
  assert.equal(h.flights[1].zoom, 17, 'the wider pills require more room before separating');
  assert.equal(h.clusters.length, 0);
});

test('web map gestures preserve the flat north-up projection used for bubble collisions', () => {
  const h = harness([point('venue')]);
  assert.deepEqual(h.restrictions, {
    dragRotate: 1,
    touchRotation: 1,
    touchPitch: 1,
    keyboardRotation: 1,
  });
  h.moveTo(14);
  assert.equal(h.markers().length, 1, 'zoom navigation remains available');
  h.markers()[0].element.onclick!();
  assert.deepEqual(h.selected, ['venue']);
});
