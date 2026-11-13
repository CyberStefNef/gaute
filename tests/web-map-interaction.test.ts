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
import * as priceDisplay from '../src/lib/price-display';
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
  const resized: (() => void)[] = [];
  const browserEvents = new Map<string, Set<() => void>>();
  const resolutionListeners = new Set<() => void>();
  const browser = {
    devicePixelRatio: 1,
    addEventListener(name: string, listener: () => void) {
      if (!browserEvents.has(name)) browserEvents.set(name, new Set());
      browserEvents.get(name)!.add(listener);
    },
    removeEventListener(name: string, listener: () => void) {
      browserEvents.get(name)?.delete(listener);
    },
    matchMedia: () => ({
      addEventListener: (_name: string, listener: () => void) => resolutionListeners.add(listener),
      removeEventListener: (_name: string, listener: () => void) =>
        resolutionListeners.delete(listener),
    }),
  };
  let resizes = 0,
    stateUpdates = 0;
  const mounted: { element: Element; removed: boolean; remove: () => void }[] = [];
  const listeners = new Map<string, ((event?: any) => void)[]>();
  const flights: { center: [number, number]; zoom: number; duration: number }[] = [];
  const clusters: unknown[][] = [];
  const selected: string[] = [];
  const selectedCities: string[] = [];
  const fits: unknown[][] = [];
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
    getPixelRatio: () => browser.devicePixelRatio,
    getMaxZoom: () => maxZoom,
    getCenter: () => ({ lng: 10.75, lat: 59.91 }),
    // The visible area follows the container like MapLibre's camera.
    getBounds: () => ({
      getWest: () => 10.75 - root.clientWidth / 7800,
      getSouth: () => 59.91 - root.clientHeight / 7000,
      getEast: () => 10.75 + root.clientWidth / 7800,
      getNorth: () => 59.91 + root.clientHeight / 7000,
    }),
    getContainer: () => root,
    queryRenderedFeatures: (_point: unknown, _options: unknown): GeoJSON.Feature[] => [],
    project: () => ({ x: 100, y: 100 }),
    on: (name: string, listener: (event?: any) => void) =>
      listeners.set(name, [...(listeners.get(name) ?? []), listener]),
    off: (name: string, listener: (event?: any) => void) =>
      listeners.set(
        name,
        (listeners.get(name) ?? []).filter((other) => other !== listener),
      ),
    flyTo: (view: (typeof flights)[number]) => flights.push(view),
    // MapLibre 5/6 resize() always resets the canvas and fires a full camera
    // move, even when the container kept its size.
    resize() {
      resizes++;
      for (const name of ['movestart', 'move', 'resize', 'moveend'])
        listeners.get(name)?.forEach((listener) => listener());
    },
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
            stateUpdates++;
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
  const t = (text: string, values: Record<string, unknown> = {}) =>
    text.replace(/%\{(\w+)\}/g, (token, name) => (name in values ? String(values[name]) : token));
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
      fitWebBounds(...args: unknown[]) {
        fits.push(args);
      },
      useWebMapStyle() {},
    },
    '@/lib/web-map-markers': { reconcileWebMarkers },
    './web-map-zoom-controls.web': { useWebMapZoomControls: () => null },
    './tab-activity': { useTabSelected: () => tab.selected },
    './gaute-map-companion.web': { GauteMapCompanion: 'Companion' },
    '@/lib/domain': { perHalf },
    '@/lib/price-estimates': priceEstimates,
    '@/lib/price-display': priceDisplay,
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
    window: browser,
    document: {
      createElement: () => new Element(),
      addEventListener: browser.addEventListener,
      removeEventListener: browser.removeEventListener,
    },
    ResizeObserver: class {
      constructor(callback: () => void) {
        resized.push(callback);
      }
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
    fits,
    clickMap: () =>
      listeners.get('click')?.forEach((listener) => listener({ point: { x: 100, y: 100 } })),
    restrictions,
    dismissed: () => dismissed,
    interactions: () => interactions,
    markers: () => mounted.filter((marker) => !marker.removed),
    root,
    resized: () => resized.forEach((callback) => callback()),
    resizes: () => resizes,
    setPixelRatio: (ratio: number) => {
      browser.devicePixelRatio = ratio;
      [...resolutionListeners].forEach((listener) => listener());
    },
    browserEvent: (name: string) => browserEvents.get(name)?.forEach((listener) => listener()),
    resolutionListeners: () => resolutionListeners.size,
    dispose: () => slots.forEach((slot) => slot?.cleanup?.()),
    /** React state changes, e.g. a new viewport that redoes all marker work. */
    stateUpdates: () => stateUpdates,
    moveTo: (nextZoom: number) => {
      map.zoom = nextZoom;
      listeners.get('moveend')?.forEach((listener) => listener());
      render();
    },
  };
}

// The Explore tab's selection, as tab-activity reports it to the web map.
const tab = { selected: true };

test('historical web markers retain compact price bubbles and accessible source warnings', () => {
  const older = point('historical');
  older.comparisonEligible = false;
  older.offer = {
    ...older.offer,
    source: 'https://venue.example/photo.jpg',
    sourceObservedAt: '2025-08-09',
    condition: 'Historical operator photograph; current price unconfirmed',
  };
  const h = harness([older], 14);
  const marker = h.markers()[0];
  assert.ok(marker);
  assert.equal((marker.element.children[0] as any).textContent, '75');
  assert.equal(marker.element.children[0].style.background, THEME.light.primary);
  assert.equal(marker.element.children[0].style.color, THEME.light.primaryForeground);
  assert.match(
    marker.element.attributes['aria-label'],
    /Price needs confirmation\. Price from 2025\./,
  );
  marker.element.onclick!();
  assert.deepEqual(h.selected, ['historical']);
  h.dispose();
});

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

test('continental zoom shows one city overview instead of scattering city names across countries', () => {
  const h = harness([], 2);
  assert.equal(h.markers().length, 1);
  const overview = h.markers()[0];
  assert.equal(overview.element.attributes['aria-label'], 'Explore cities');
  overview.element.onclick!();
  assert.equal(h.fits.length, 1);
  assert.equal(h.fits[0][2], 6);
  assert.equal(h.fits[0][3], true);
  assert.equal(h.interactions(), 1);
  h.moveTo(6);
  assert.equal(overview.removed, true);
  assert.equal(h.markers().length, cities.CITY_IDS.length, 'zooming in restores each city target');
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

test('an unselected Explore tab keeps its markers while other tabs change the shared results', () => {
  const points = largeCluster().slice(0, 2);
  const h = harness(points);
  const shown = h.markers();
  assert.equal(shown.length, 1);
  try {
    tab.selected = false;
    // Prices search narrows the shared results while the map tab is hidden.
    h.props.points = [];
    h.render();
    assert.deepEqual(h.markers(), shown, 'the hidden map does no marker work');
    tab.selected = true;
    h.render();
    assert.equal(h.markers().length, 0, 'returning to the map shows the current results');
    assert.equal(shown[0].removed, true);
  } finally {
    tab.selected = true;
  }
});

test('a map hidden beneath a pushed screen keeps its size and returns without any camera work', () => {
  const h = harness(largeCluster().slice(0, 2));
  const settled = h.stateUpdates();
  // The observer's first report is the size the map was created with.
  h.resized();
  assert.equal(h.resizes(), 0, 'an unchanged size never resets the canvas');
  // On web the stack hides the tabs with display:none: the container reports 0×0.
  h.root.clientWidth = 0;
  h.root.clientHeight = 0;
  h.resized();
  assert.equal(h.resizes(), 0, 'no degenerate camera move while hidden');
  // Back on Explore at the same size: no resize, no viewport, no marker work.
  h.root.clientWidth = 390;
  h.root.clientHeight = 700;
  h.resized();
  h.render();
  assert.equal(h.resizes(), 0);
  assert.equal(h.stateUpdates(), settled, 'returning to the map does not re-render it');
  // A real size change (rotation, a desktop window) still resizes and updates the view.
  h.root.clientWidth = 844;
  h.root.clientHeight = 390;
  h.resized();
  h.render();
  assert.equal(h.resizes(), 1);
  assert.ok(h.stateUpdates() > settled, 'the new visible area reaches the markers');
  assert.ok(h.markers().length > 0);
});

test('display resolution changes resize the canvas once even when its CSS box stays the same', () => {
  const h = harness(largeCluster().slice(0, 2));
  h.setPixelRatio(2.625);
  assert.equal(h.resizes(), 1);
  assert.equal(h.resolutionListeners(), 1, 'the new resolution is watched');
  h.browserEvent('resize');
  h.resized();
  h.browserEvent('pageshow');
  assert.equal(h.resizes(), 1, 'duplicate browser events do no extra canvas work');
  h.setPixelRatio(1);
  assert.equal(h.resizes(), 2, 'a second resolution change is still observed');
  h.dispose();
  assert.equal(h.resolutionListeners(), 0);
  h.browserEvent('resize');
  h.setPixelRatio(2);
  assert.equal(h.resizes(), 2, 'an unmounted map has no browser listeners');
});

test('a resolution change while hidden is applied when the page becomes visible', () => {
  const h = harness(largeCluster().slice(0, 2));
  h.root.clientWidth = 0;
  h.root.clientHeight = 0;
  h.setPixelRatio(3);
  assert.equal(h.resizes(), 0, 'a hidden canvas keeps its last usable dimensions');
  h.root.clientWidth = 390;
  h.root.clientHeight = 700;
  h.browserEvent('visibilitychange');
  assert.equal(h.resizes(), 1, 'returning at the same CSS size applies the new resolution');
  h.browserEvent('pageshow');
  assert.equal(h.resizes(), 1);
  h.dispose();
});

test('a camera event that ends at the same view does not start marker work again', () => {
  const h = harness(largeCluster().slice(0, 2));
  const settled = h.stateUpdates();
  h.moveTo(h.map.zoom);
  assert.equal(h.stateUpdates(), settled);
  h.moveTo(h.map.zoom + 1);
  assert.ok(h.stateUpdates() > settled);
});
