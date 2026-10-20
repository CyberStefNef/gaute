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
function load(name: string) {
  const source = readFileSync(
    new URL('../src/components/' + name + '.tsx', import.meta.url),
    'utf8',
  );
  const code = transformSync(source, { loader: 'tsx', format: 'cjs', jsx: 'transform' }).code;
  const module = { exports: {} as any };
  const mocks: Record<string, unknown> = {
    react,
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
    '@/lib/domain': { perHalf },
    '@/lib/price-estimates': priceEstimates,
    '@/lib/copy': { conditionLabel },
    '@/lib/currency': { createMapPriceFormatter },
    '@/lib/currency-context': {
      useCurrency: () => ({ price: (amount: number, currency: string) => ({ amount, currency }) }),
    },
    './gaute-map-companion': { GauteMapCompanion: 'Companion' },
    '@/lib/map-theme': { useOfflineMapStyle: () => ({}) },
    '@/lib/queue-route': { queueMarkers },
    '@/lib/routes': { venuePlace: (v: any) => ({ ...v, name: v.name }) },
    '@/components/map-zoom-controls': { MapZoomControls: 'Zoom' },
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

test('native map shows approximate labels and an explicit accessible estimate description', () => {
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
    nodes.some((node) =>
      String(node.props?.accessibilityLabel || '').includes('Estimated price, ≈ 120'),
    ),
  );
  assert.ok(nodes.includes('≈ 120'));
  assert.ok(!nodes.includes('Estimated price'));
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
  assert.ok(conditional.includes('≈ 120 *'));
  assert.ok(
    conditional.some((node) =>
      String(node.props?.accessibilityLabel || '').includes(
        'Check access and availability. Student membership required',
      ),
    ),
  );
});
