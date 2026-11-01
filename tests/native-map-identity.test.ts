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
import * as cities from '../src/lib/cities';
import { createMapPriceFormatter } from '../src/lib/currency';
import { perHalf } from '../src/lib/domain';
import * as priceEstimates from '../src/lib/price-estimates';
import { conditionLabel } from '../src/lib/copy';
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
  useEffect: () => {},
};
// Render the actual component bodies without native views. Reconcile marker keys
// exactly as React does, enforcing MapLibre's useFrozenId contract across renders.
function load(
  name: string,
  mapStyle: { sources: Record<string, unknown> } = { sources: { overview: {} } },
  runtime: any = react,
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
      useTranslation: () => ({ t: (s: string) => s, number: String, locale: 'en' }),
    },
    '@/lib/appearance': { useAppTheme: () => ({ isDark: false, colors: THEME.light }) },
    '@/lib/map-startup': mapStartup,
    '@/lib/map-markers': mapMarkers,
    '@/lib/map-points': mapPoints,
    '@/lib/cities': cities,
    '@/lib/use-cities-revision': { useCitiesRevision: () => cities.getCitiesRevision() },
    '@/lib/domain': { perHalf },
    '@/lib/price-estimates': priceEstimates,
    '@/lib/copy': { conditionLabel },
    '@/lib/currency': { createMapPriceFormatter },
    '@/lib/currency-context': {
      useCurrency: () => ({ price: (amount: number, currency: string) => ({ amount, currency }) }),
    },
    './gaute-map-companion': { GauteMapCompanion: 'Companion' },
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
  return [
    ...(element.type === 'Marker' ? [element] : []),
    ...(element.children || []).flatMap(markers),
  ];
}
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
