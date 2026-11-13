import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { transformSync } from 'esbuild';
import { queueMarkers } from '../src/lib/queue-route';
import type { QueueVisit } from '../src/lib/queue-route';
import * as mapStartup from '../src/lib/map-startup';
import * as mapMarkers from '../src/lib/map-markers';
import * as mapPoints from '../src/lib/map-points';
import * as nativeMapViewport from '../src/lib/native-map-viewport';
import * as cities from '../src/lib/cities';
import { createMapPriceFormatter } from '../src/lib/currency';
import { perHalf } from '../src/lib/domain';
import * as priceEstimates from '../src/lib/price-estimates';
import * as priceDisplay from '../src/lib/price-display';
import { offerTermsLabel } from '../src/lib/offer-terms';
import { THEME } from '../src/lib/theme';
import { cityForRoutePlace } from '../src/lib/routes';

type Element = { type: unknown; key?: string; props: Record<string, any>; children: any[] };
const react = {
  createElement(type: unknown, props: Record<string, any> | null, ...children: any[]): Element {
    return { type, key: props?.key, props: props || {}, children };
  },
  useState: <T>(value: T | (() => T)) => {
    const resolved = typeof value === 'function' ? (value as () => T)() : value;
    return [
      resolved && typeof resolved === 'object' && 'zoom' in resolved && !('latitude' in resolved)
        ? { ...resolved, bounds: [10.7, 59.8, 10.8, 60] }
        : resolved,
      () => {},
    ];
  },
  useMemo: <T>(read: () => T) => read(),
  useRef: () => ({ current: null }),
  useCallback: <T>(fn: T) => fn,
  useEffect: (_effect: () => unknown) => {},
};
// Render the actual component bodies without native views. Reconcile marker keys
// exactly as React does, enforcing MapLibre's useFrozenId contract across renders.
function load(
  name: string,
  mapStyle: { sources: Record<string, unknown> } = { sources: { overview: {} } },
  runtime: any = react,
  screenReader = true,
) {
  const source = readFileSync(
    new URL('../src/components/' + name + '.tsx', import.meta.url),
    'utf8',
  );
  const code = transformSync(source, { loader: 'tsx', format: 'cjs', jsx: 'transform' }).code;
  const module = { exports: {} as any };
  const mocks: Record<string, unknown> = {
    react: runtime,
    'react-native': { View: 'View', Text: 'Text', StyleSheet: { absoluteFill: {} } },
    '@maplibre/maplibre-react-native': {
      Map: 'Map',
      Camera: 'Camera',
      GeoJSONSource: 'GeoJSONSource',
      Layer: 'Layer',
      Marker: 'Marker',
      TransformRequestManager: { addHeader: () => {} },
    },
    '@/lib/language': {
      useTranslation: () => ({
        t: (s: string, values: Record<string, unknown> = {}) =>
          s.replace(/%\{(\w+)\}/g, (token, name) =>
            name in values ? String(values[name]) : token,
          ),
        number: String,
        locale: 'en',
      }),
    },
    '@/lib/appearance': { useAppTheme: () => ({ isDark: false, colors: THEME.light }) },
    '@/lib/map-startup': mapStartup,
    '@/lib/map-markers': mapMarkers,
    '@/lib/map-points': mapPoints,
    '@/lib/native-map-viewport': nativeMapViewport,
    '@/lib/cities': cities,
    '@/lib/use-cities-revision': { useCitiesRevision: () => cities.getCitiesRevision() },
    '@/lib/domain': { perHalf },
    '@/lib/price-estimates': priceEstimates,
    '@/lib/price-display': priceDisplay,
    '@/lib/offer-terms': { offerTermsLabel },
    '@/lib/currency': { createMapPriceFormatter },
    '@/lib/currency-context': {
      useCurrency: () => ({ price: (amount: number, currency: string) => ({ amount, currency }) }),
    },
    // Screens load maps through lazy-maps; the identity contract is the map view's own.
    './lazy-maps': { JourneyMap: (props: object) => load('journey-map', mapStyle)(props) },
    './map-zoom-controls': { MapZoomControls: 'Zoom' },
    './gaute-map-companion': { GauteMapCompanion: 'Companion' },
    './map-marker-pool': { MapMarkerPool: 'MapMarkerPool' },
    './native-map-bubbles': { NativeMapBubbles: 'NativeMapBubbles' },
    '@/lib/map-bubble-layers': { supportsMapBubble: () => true },
    '@/lib/use-map-screen-reader': { useMapScreenReader: () => screenReader },
    '@/lib/map-theme': { useOfflineMapStyle: () => mapStyle },
    '@/lib/queue-route': { queueMarkers },
    '@/lib/routes': { cityForRoutePlace, venuePlace: (v: any) => ({ ...v, name: v.name }) },
    '@/components/map-zoom-controls': { MapZoomControls: 'Zoom' },
    './map-attribution': { MapAttribution: 'MapAttribution' },
    './map-load-status': { MapLoadStatus: 'MapLoadStatus' },
  };
  const fallback = createRequire(import.meta.url);
  new Function('require', 'module', 'exports', code)(
    (id: string) => (id in mocks ? mocks[id] : fallback(id)),
    module,
    module.exports,
  );
  return module.exports.default as (props: any) => Element;
}
function markers(element: any): Element[] {
  if (!element) return [];
  if (Array.isArray(element)) return element.flatMap(markers);
  if (typeof element.type === 'function') return markers(element.type(element.props));
  return [
    ...(element.type === 'Marker' ? [element] : []),
    ...(element.children || []).flatMap(markers),
  ];
}
function find(element: any, type: string): Element[] {
  if (!element) return [];
  if (Array.isArray(element)) return element.flatMap((child) => find(child, type));
  return [...(element.type === type ? [element] : []), ...find(element.children, type)];
}

test('ordinary native rendering uses map layers for bubbles and preserves cluster and venue actions', () => {
  const venue = {
    id: 'left',
    name: 'Left',
    address: '',
    latitude: 59.91,
    longitude: 10.75,
    offers: [],
  };
  const points = [
    { venue, offer: { price: 79, ml: 500, currency: 'NOK' } },
    {
      venue: { ...venue, id: 'right', longitude: 10.751 },
      offer: { price: 89, ml: 500, currency: 'NOK' },
    },
  ];
  for (const zoom of [12, 17]) {
    const moves: any[] = [];
    const selected: string[] = [];
    const tree = load(
      'beer-map',
      { sources: { overview: {} } },
      react,
      false,
    )({
      points,
      initialView: { ...venue, zoom },
      onSelect: (id: string) => selected.push(id),
    });
    assert.equal(markers(tree).length, 0, 'ordinary bubbles create no native view annotations');
    const bubbles = find(tree, 'NativeMapBubbles');
    assert.equal(bubbles.length, 1);
    const groups = bubbles[0].props.groups;
    assert.equal(groups.length, zoom === 12 ? 1 : 2);
    find(tree, 'Camera')[0].props.ref.current = { flyTo: (value: any) => moves.push(value) };
    bubbles[0].props.onSelect(groups[0]);
    assert.equal(moves.length, zoom === 12 ? 1 : 0);
    assert.equal(selected.length, zoom === 17 ? 1 : 0);
  }
});

test('native bubbles split during zoom, preserve the final camera, and never save intermediate views', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
  const slots: any[] = [];
  let cursor = 0;
  const hooks = {
    ...react,
    useState: (initial: any): any => {
      const index = cursor++;
      if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;
      return [
        slots[index],
        (next: any) => {
          slots[index] = typeof next === 'function' ? next(slots[index]) : next;
        },
      ];
    },
    useRef: (initial?: any): any => {
      const index = cursor++;
      return (slots[index] ??= { current: initial });
    },
    useMemo: (read: () => any, dependencies?: any[]): any => {
      const index = cursor++;
      if (!slots[index] || dependencies?.some((value, i) => value !== slots[index].deps?.[i]))
        slots[index] = { value: read(), deps: dependencies };
      return slots[index].value;
    },
  };
  const render = load('beer-map', { sources: { overview: {} } }, hooks);
  const venue = {
    id: 'oslo-left',
    name: 'Left',
    address: 'Oslo',
    latitude: 59.91,
    longitude: 10.75,
    offers: [],
  };
  const offer = { price: 75, ml: 500, currency: 'NOK' };
  const views: any[] = [];
  const selected: string[] = [];
  const props = {
    initialView: { latitude: 59.91, longitude: 10.75, zoom: 12 },
    points: [
      { venue, offer },
      { venue: { ...venue, id: 'oslo-right', longitude: 10.751 }, offer },
      { venue: { ...venue, id: 'other-city', longitude: 13 }, offer },
    ],
    onSelect: (id: string) => selected.push(id),
    onViewChange: (view: any) => views.push(view),
  };
  const draw = () => {
    cursor = 0;
    return render(props);
  };
  let tree = draw();
  assert.equal(markers(tree).length, 0, 'do not mount all cities before the viewport is known');
  tree.props.onLayout({ nativeEvent: { layout: { width: 390, height: 700 } } });
  tree = draw();
  assert.equal(markers(tree).length, 1, 'first layout already culls other cities');
  const event = (zoom: number) => ({
    nativeEvent: { zoom, center: [10.75, 59.91], bounds: [10.74, 59.9, 10.76, 59.92] },
  });
  find(tree, 'Map')[0].props.onRegionWillChange(event(12));
  tree = draw();
  t.mock.timers.tick(10);
  find(tree, 'Map')[0].props.onRegionIsChanging(event(16));
  t.mock.timers.tick(90);
  tree = draw();
  assert.equal(markers(tree).length, 2, 'bubbles split before the gesture ends');
  assert.equal(views.length, 0, 'intermediate camera events do not write saved views');
  let stopped = false;
  markers(tree)[1].props.onPress({ stopPropagation: () => (stopped = true) });
  assert.equal(stopped, true);
  assert.equal(selected.length, 1, 'a separated venue opens directly');
  find(tree, 'Map')[0].props.onRegionIsChanging(event(18));
  find(tree, 'Map')[0].props.onRegionDidChange(event(12));
  t.mock.timers.tick(200);
  tree = draw();
  assert.equal(markers(tree).length, 1, 'a pending zoom cannot replace the final camera');
  assert.equal(views.length, 1);
  assert.equal(views[0].zoom, 12);
});

test('native map effect reconnection preserves a panned viewport and accepts new focus requests', () => {
  const slots: any[] = [];
  let cursor = 0;
  let effects: (() => unknown)[] = [];
  const hooks = {
    ...react,
    useState: (initial: any): any => {
      const index = cursor++;
      if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;
      return [
        slots[index],
        (next: any) => {
          slots[index] = typeof next === 'function' ? next(slots[index]) : next;
        },
      ];
    },
    useRef: (initial?: any): any => {
      const index = cursor++;
      return (slots[index] ??= { current: initial });
    },
    // Activity reconnects effects even when their dependency arrays are unchanged.
    useEffect: (effect: () => unknown) => {
      effects.push(effect);
    },
  };
  const render = load('beer-map', { sources: { overview: {} } }, hooks);
  const moves: unknown[] = [];
  const props = {
    points: [],
    focus: { latitude: 59.91, longitude: 10.75, zoom: 13 },
    onSelect() {},
  };
  const draw = () => {
    cursor = 0;
    effects = [];
    const tree = render(props);
    find(tree, 'Camera')[0].props.ref.current = { flyTo: (view: unknown) => moves.push(view) };
    effects.forEach((effect) => effect());
    return tree;
  };
  const tree = draw();
  assert.equal(moves.length, 0, 'focus waits for the native camera');
  find(tree, 'Map')[0].props.onDidFinishLoadingStyle();
  const readyTree = draw();
  assert.equal(moves.length, 1, 'the first ready camera applies startup focus');
  find(readyTree, 'Map')[0].props.onRegionDidChange({
    nativeEvent: { center: [10.8, 59.95], zoom: 16, bounds: [10.7, 59.9, 10.9, 60] },
  });
  draw();
  assert.equal(moves.length, 1, 'reconnecting after a tab return does not replay old focus');
  props.focus = { latitude: 55.68, longitude: 12.56, zoom: 14 };
  draw();
  assert.equal(moves.length, 2, 'a focus requested while hidden still applies on return');
  assert.deepEqual(moves[1], { center: [12.56, 55.68], zoom: 14, duration: 650 });
});

test('native cluster taps list up to three places, expand larger groups and retain shared premises', () => {
  for (const [count, zoom, separation] of [
    [2, 12, 0.001],
    [3, 12, 0.001],
    [4, 12, 0.001],
    [4, 12, 0],
    [4, 20, 0],
    [4, 21, 0],
  ]) {
    const venue = {
      id: 'oslo-cheap',
      name: 'Cheap',
      address: 'Oslo',
      latitude: 59.91,
      longitude: 10.75,
      offers: [],
    };
    const venues = [
      venue,
      ...Array.from({ length: count - 1 }, (_, i) => ({
        ...venue,
        id: 'oslo-other-' + i,
        longitude: 10.75 + separation,
      })),
    ];
    const moves: any[] = [];
    const clusters: any[] = [];
    let interactions = 0;
    let dismissals = 0;
    const tree = load('beer-map')({
      initialView: { latitude: 59.91, longitude: 10.75, zoom },
      points: venues.map((venue) => ({ venue, offer: { price: 75, ml: 500, currency: 'NOK' } })),
      onSelect: () => assert.fail('a cluster must expose all member venues'),
      onCluster: (venues: any[]) => clusters.push(venues),
      onInteraction: () => interactions++,
      onDismiss: () => dismissals++,
    });
    find(tree, 'Camera')[0].props.ref.current = { flyTo: (move: any) => moves.push(move) };
    markers(tree)[0].props.onPress({ stopPropagation() {} });
    assert.equal(interactions, 1);
    if (count > 3 && zoom < 20 && separation > 0) {
      assert.equal(moves[0].zoom, 15, 'choose a zoom that really separates this dense cluster');
      assert.equal(moves[0].center[0], (venues[0].longitude + venues[1].longitude) / 2);
      assert.equal(clusters.length, 0, 'expanding a cluster keeps the map visible');
      assert.equal(dismissals, 1);
    } else {
      assert.equal(moves.length, 0, 'small clusters, shared premises or high zoom use the list');
      assert.deepEqual(clusters[0], venues);
      assert.equal(dismissals, 0, 'keep the map still while showing the list');
    }
  }
});

test('native price taps have 44-point targets without shifting visual bubble collision bounds', () => {
  const venue = {
    id: 'oslo-tap',
    name: 'Tap',
    address: 'Oslo',
    latitude: 59.91,
    longitude: 10.75,
    offers: [],
  };
  for (const count of [1, 2]) {
    const tree = load('beer-map')({
      initialView: { ...venue, zoom: 17 },
      points: Array.from({ length: count }, (_, index) => ({
        venue: { ...venue, id: venue.id + index },
        offer: { price: 75, ml: 500, currency: 'NOK' },
      })),
      onSelect() {},
    });
    const marker = markers(tree)[0];
    const target = marker.children[0];
    const visual = target.children[0];
    const pill = visual.children[0];
    assert.ok(target.props.style.width >= 44 && target.props.style.height >= 44);
    assert.equal(target.props.collapsable, false);
    assert.equal(target.props.style.alignItems, 'center');
    assert.equal(target.props.style.justifyContent, 'center');
    const bounds = mapMarkers.mapMarkerBounds('75', count);
    const left =
      -target.props.style.width / 2 +
      (target.props.style.width - visual.props.style.width) / 2 +
      pill.props.style.left;
    const top =
      -target.props.style.height / 2 +
      (target.props.style.height - visual.props.style.height) / 2 +
      pill.props.style.top;
    assert.equal(left, bounds.left);
    assert.equal(top, bounds.top);
    assert.equal(left + pill.props.style.width, bounds.right);
    assert.equal(top + pill.props.style.height, bounds.bottom);
  }
});

test('VoiceOver can activate city, price, place, target and shared-premises map buttons', () => {
  const venue = {
    id: 'oslo-accessible',
    name: 'Accessible',
    address: 'Oslo',
    latitude: 59.91,
    longitude: 10.75,
    offers: [],
  };
  const offer = { price: 75, ml: 500, currency: 'NOK' };
  const actions: string[] = [];
  let interactions = 0;
  const base = {
    onSelect: (id: string) => actions.push(id),
    onCitySelect: (id: string) => actions.push('city:' + id),
    onCluster: (venues: any[]) => actions.push('cluster:' + venues.length),
    onInteraction: () => interactions++,
  };
  const scenarios = [
    { props: { points: [{ venue, offer }] }, marker: 'city-oslo', action: 'city:oslo' },
    {
      props: { points: [{ venue, offer }], initialView: { ...venue, zoom: 17 } },
      marker: 'venue-' + venue.id,
      action: venue.id,
    },
    {
      props: { points: [], unpricedVenues: [venue], initialView: { ...venue, zoom: 17 } },
      marker: 'venue-' + venue.id,
      action: venue.id,
    },
    { props: { points: [], target: venue }, marker: 'target-venue', action: venue.id },
    {
      props: {
        points: [
          { venue, offer },
          { venue: { ...venue, id: 'oslo-shared' }, offer },
        ],
        initialView: { ...venue, zoom: 12 },
      },
      marker: 'venue-' + venue.id,
      action: 'cluster:2',
    },
  ];
  for (const scenario of scenarios) {
    const tree = load('beer-map')({ ...base, ...scenario.props });
    const pool = find(tree, 'MapMarkerPool');
    assert.equal(pool.length, 1);
    assert.ok(markers(pool).length > 0);
    assert.equal(
      markers(pool).length,
      markers(tree).length,
      'city, venue, cluster and target annotations must all use the pool',
    );
    const marker = markers(tree).find((marker) => marker.props.id === scenario.marker);
    assert.ok(marker, scenario.marker);
    const button = find(marker, 'View').find((view) => view.props.accessibilityRole === 'button');
    assert.ok(
      button?.props.onAccessibilityTap,
      'native accessibility activation must reach ' + scenario.marker,
    );
    button.props.onAccessibilityTap();
    assert.equal(actions.at(-1), scenario.action);
  }
  assert.equal(
    interactions,
    scenarios.length,
    'accessibility activation also cancels automatic map repositioning',
  );
});

test('native continental zoom aggregates cities and both touch and accessibility reveal the city overview', () => {
  for (const zoom of [0, 2, mapStartup.CITY_OVERVIEW_ZOOM - 0.01]) {
    const tree = load('beer-map')({
      points: [],
      initialView: { latitude: 59, longitude: 10, zoom },
      onSelect() {},
    });
    const cityMarkers = markers(tree).filter((marker) => marker.props.id.startsWith('city-'));
    assert.equal(cityMarkers.length, 1);
    assert.equal(cityMarkers[0].props.id, 'city-overview');
    assert.deepEqual(cityMarkers[0].props.offset, [0, 0]);
    const fits: any[] = [];
    find(tree, 'Camera')[0].props.ref.current = { fitBounds: (...args: any[]) => fits.push(args) };
    let stopped = false;
    cityMarkers[0].props.onPress({
      stopPropagation() {
        stopped = true;
      },
    });
    assert.equal(stopped, true);
    const button = find(cityMarkers[0], 'View').find(
      (view) => view.props.accessibilityRole === 'button',
    )!;
    assert.equal(button.props.accessibilityLabel, 'Explore cities');
    button.props.onAccessibilityTap();
    assert.equal(fits.length, 2);
    assert.deepEqual(fits[0][0], mapStartup.supportedMapBounds());
    assert.equal(fits[0][1].duration, 650);
    const expanded = load('beer-map')({
      points: [],
      initialView: { latitude: 59, longitude: 10, zoom: mapStartup.CITY_OVERVIEW_ZOOM },
      onSelect() {},
    });
    assert.equal(markers(expanded).length, cities.CITY_IDS.length);
    assert.ok(markers(expanded).every((marker) => marker.props.id !== 'city-overview'));
  }
});

test('native city markers fly directly to their city before any price results are ready', () => {
  const moves: any[] = [];
  const citiesSelected: string[] = [];
  const tree = load('beer-map')({
    points: [],
    onSelect() {},
    onCitySelect: (city: string) => citiesSelected.push(city),
  });
  assert.equal(markers(tree).length, cities.CITY_IDS.length);
  find(tree, 'Camera')[0].props.ref.current = { flyTo: (view: unknown) => moves.push(view) };
  const marker = markers(tree).find((marker) => marker.props.id === 'city-gothenburg')!;
  let stopped = false;
  marker.props.onPress({
    stopPropagation: () => {
      stopped = true;
    },
  });
  assert.equal(stopped, true);
  assert.equal(moves[0].zoom, 12);
  assert.deepEqual(moves[0].center, [
    cities.CITIES.gothenburg.center.longitude,
    cities.CITIES.gothenburg.center.latitude,
  ]);
  assert.deepEqual(citiesSelected, ['gothenburg']);
});

test('native base-map label queries never block input or override a newer gesture', async () => {
  const tree = load('beer-map')({ points: [], onSelect() {} });
  const map = find(tree, 'Map')[0];
  const moves: any[] = [];
  find(tree, 'Camera')[0].props.ref.current = { flyTo: (view: unknown) => moves.push(view) };
  let resolve!: (features: GeoJSON.Feature[]) => void;
  map.props.ref.current = {
    queryRenderedFeatures: () =>
      new Promise((done) => {
        resolve = done;
      }),
  };
  const press = { nativeEvent: { lngLat: [10.75, 59.91], point: [100, 100] } };
  const city: GeoJSON.Feature = {
    type: 'Feature',
    properties: { kind: 'locality', name: 'Oslo' },
    geometry: { type: 'Point', coordinates: [10.75, 59.91] },
  };
  assert.equal(
    map.props.onPress(press),
    undefined,
    'the tap handler does not await the native query',
  );
  tree.props.onTouchStart();
  resolve([city]);
  await Promise.resolve();
  assert.equal(moves.length, 0, 'a late label result cannot interrupt another touch');
  map.props.onPress(press);
  resolve([city]);
  await Promise.resolve();
  assert.equal(moves.length, 1);
  assert.equal(moves[0].zoom, 12);
});

test('native map waits for tile sources before mounting its initial camera', () => {
  const style = { sources: {} as Record<string, unknown> };
  const render = load('beer-map', style);
  const props = {
    points: [],
    onSelect: () => {},
    initialView: { latitude: 55.605, longitude: 13.0038, zoom: 12 },
  };
  function find(node: any, type: string): Element[] {
    if (!node) return [];
    if (Array.isArray(node)) return node.flatMap((child) => find(child, type));
    return [...(node.type === type ? [node] : []), ...find(node.children, type)];
  }
  assert.equal(find(render(props), 'Map').length, 0);
  assert.equal(find(render(props), 'Camera').length, 0);
  style.sources.overview = {
    type: 'vector',
    url: 'pmtiles://https://gaute.beer/maps/overview.pmtiles',
  };
  const loaded = render(props);
  assert.equal(find(loaded, 'Map').length, 1);
  assert.equal(find(loaded, 'Map')[0].props.touchRotate, false);
  assert.equal(find(loaded, 'Map')[0].props.touchPitch, false);
  assert.deepEqual(JSON.parse(find(loaded, 'Map')[0].props.mapStyle).sources, style.sources);
  assert.deepEqual(find(loaded, 'Camera')[0].props.initialViewState, {
    center: [13.0038, 55.605],
    zoom: 12,
  });
});
test('native overview renders a city received from the server after the component module was loaded', async () => {
  let hook = 0;
  const state: any[] = [],
    effects: (() => void)[] = [];
  const runtime = {
    ...react,
    useState: (initial: any) => {
      const key = hook++;
      if (!(key in state)) state[key] = typeof initial === 'function' ? initial() : initial;
      return [
        state[key],
        (value: any) => {
          state[key] = typeof value === 'function' ? value(state[key]) : value;
        },
      ];
    },
    useRef: () => ({
      current: new Proxy(
        { project: async () => [100, 100] },
        { get: (target, key) => (key in target ? (target as any)[key] : () => {}) },
      ),
    }),
    useEffect: (effect: () => void) => {
      effects.push(effect);
    },
  };
  const renderComponent = load('beer-map', undefined, runtime);
  const render = (props: any) => {
    hook = 0;
    return renderComponent(props);
  };
  const previous = cities.CITY_IDS.map((id) => cities.CITIES[id]);
  const city: cities.City = {
    ...cities.BOOTSTRAP_CITIES.oslo,
    id: 'server-city-7',
    name: 'Published City',
    localName: 'Published City',
    center: { latitude: 63.4, longitude: 20.2 },
    bounds: [20, 63.2, 20.5, 63.6],
  };
  try {
    cities.installCatalogueCities({ cities: [...previous, city] });
    const props = {
      points: [],
      unpricedVenues: [
        {
          id: 'published',
          city: city.id,
          name: 'Published venue',
          address: '',
          ...city.center,
          offers: [],
        },
      ],
      onSelect: () => {},
    };
    const initial = render(props);
    function findMap(n: any): any {
      return !n
        ? undefined
        : Array.isArray(n)
          ? n.map(findMap).find(Boolean)
          : n.type === 'Map'
            ? n
            : (n.children || []).map(findMap).find(Boolean);
    }
    initial.props.onLayout({ nativeEvent: { layout: { width: 390, height: 844 } } });
    findMap(initial).props.onDidFinishLoadingMap();
    render(props);
    for (const effect of effects.splice(0)) effect();
    for (let i = 0; i < 8; i++) await Promise.resolve();
    const rendered = render(props);
    const aggregate = markers(rendered).find((marker) => marker.key === 'city-server-city-7');
    assert.ok(aggregate);
    assert.deepEqual(aggregate.props.lngLat, [20.2, 63.4]);
    cities.installCatalogueCities({ cities: previous });
    assert.ok(!markers(render(props)).some((marker) => marker.key === 'city-server-city-7'));
  } finally {
    cities.installCatalogueCities({ cities: previous });
  }
});
function reconcile(before: Element, after: Element) {
  const previous = new Map(markers(before).map((marker) => [marker.key, marker.props.id]));
  for (const marker of markers(after))
    if (previous.has(marker.key))
      assert.equal(
        marker.props.id,
        previous.get(marker.key),
        'MapLibre throws `id` cannot be changed for a retained marker',
      );
}
const start = { id: 'start', name: 'Start', latitude: 59.91, longitude: 10.75 },
  end = { ...start, id: 'end', name: 'End', longitude: 10.76 };
test('native route endpoint retains its MapLibre ID when stops are added, cleared or recalculated', () => {
  const render = load('route-map'),
    props = { start, end, onStop: () => {} };
  const plan = {
    walk: {
      coordinates: [
        [10.75, 59.91],
        [10.76, 59.91],
      ],
    },
    stops: [{ venue: { ...start, id: 'bar', name: 'Bar' } }],
  };
  const empty = render(props),
    planned = render({ ...props, plan }),
    changed = render({
      ...props,
      plan: { ...plan, stops: [...plan.stops, { venue: { ...end, id: 'bar2' } }] },
    });
  reconcile(empty, planned);
  reconcile(planned, changed);
  reconcile(changed, empty);
});
test('native queue marker retains its MapLibre ID when the first entry at a shared position changes', () => {
  const render = load('queue-route-map');
  const visit = (key: string): QueueVisit => ({
    key,
    number: 1,
    venueId: 'bar',
    name: 'Bar',
    address: '',
    latitude: 59.91,
    longitude: 10.75,
    beers: [],
  });
  const props = { onVisit: () => {} };
  reconcile(
    render({ ...props, visits: [visit('old'), visit('other')] }),
    render({ ...props, visits: [visit('other')] }),
  );
  reconcile(
    render({ ...props, visits: [visit('old'), visit('other')] }),
    render({ ...props, visits: [visit('other'), visit('old')] }),
  );
});

test('native venue markers retain their identity when a catalogue refresh adds or removes a price', () => {
  const render = load('beer-map');
  const venue = {
    id: 'oslo-refresh',
    name: 'Bar',
    address: 'Oslo',
    latitude: 59.91,
    longitude: 10.75,
    offers: [],
  };
  const props = {
    initialView: { latitude: 59.91, longitude: 10.75, zoom: 17 },
    onSelect: () => {},
  };
  const unpriced = render({ ...props, points: [], unpricedVenues: [venue] });
  const priced = render({
    ...props,
    points: [{ venue, offer: { price: 75, ml: 500, currency: 'NOK' } }],
  });
  assert.ok(markers(unpriced).some((marker) => marker.key === venue.id));
  assert.ok(markers(priced).some((marker) => marker.key === venue.id));
  reconcile(unpriced, priced);
  reconcile(priced, unpriced);
});

test('native historical markers retain compact price bubbles and accessible source warnings', () => {
  const venue = {
    id: 'oslo-historical',
    name: 'Historical Bar',
    address: 'Oslo',
    latitude: 59.91,
    longitude: 10.75,
    offers: [],
  };
  const selected: string[] = [];
  const tree = load('beer-map')({
    initialView: { ...venue, zoom: 14 },
    points: [
      {
        venue,
        comparisonEligible: false,
        offer: {
          price: 75,
          ml: 500,
          currency: 'NOK',
          sourceKind: 'menu',
          source: 'https://venue.example/photo.jpg',
          sourceObservedAt: '2025-08-09',
          condition: 'Historical operator photograph; current price unconfirmed',
        },
      },
    ],
    onSelect: (id: string) => selected.push(id),
  });
  const button = find(tree, 'View').find((node) => node.props.accessibilityRole === 'button');
  assert.ok(button);
  const price = find(tree, 'Text').find((node) => node.children.includes('75'));
  assert.ok(price);
  assert.equal(price.props.style.color, THEME.light.primaryForeground);
  assert.match(button.props.accessibilityLabel, /Price needs confirmation\. Price from 2025\./);
  button.props.onAccessibilityTap();
  assert.deepEqual(selected, [venue.id]);
});

test('native map never renders preliminary price bubbles, including conditional estimates', () => {
  const render = load('beer-map');
  const venue = {
    id: 'oslo-estimated',
    name: 'Estimated Bar',
    address: 'Oslo',
    latitude: 59.91,
    longitude: 10.75,
    offers: [],
  };
  const offer = {
    price: 120,
    ml: 500,
    currency: 'NOK',
    priceEstimate: {
      low: 100,
      high: 145,
      basis: 'Context',
      confidence: 'low',
      sources: ['https://example.org/menu'],
    },
  };
  const tree = render({
    initialView: { latitude: 59.91, longitude: 10.75, zoom: 17 },
    points: [{ venue, offer }],
    onSelect: () => {},
  });
  const flatten = (node: any): any[] =>
    !node
      ? []
      : Array.isArray(node)
        ? node.flatMap(flatten)
        : [node, ...(node.children || []).flatMap(flatten)];
  const nodes = flatten(tree);
  assert.ok(
    !nodes.some((node) => String(node.props?.accessibilityLabel || '').includes('Estimated price')),
  );
  assert.ok(!nodes.includes('≈ 120'));
  assert.ok(!markers(tree).some((marker) => marker.key === venue.id));
  const conditional = flatten(
    render({
      ...{ initialView: { latitude: 59.91, longitude: 10.75, zoom: 17 }, onSelect: () => {} },
      points: [
        {
          venue,
          offer: { ...offer, condition: 'Student membership required' },
          comparisonEligible: false,
        },
      ],
    }),
  );
  assert.ok(!conditional.includes('≈ 120 *'));
});
