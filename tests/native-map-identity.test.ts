import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { transformSync } from 'esbuild';
import { queueMarkers } from '../src/lib/queue-route';
import type { QueueVisit } from '../src/lib/queue-route';

type Element = { type: unknown; key?: string; props: Record<string, any>; children: any[] };
const react = {
  createElement(type: unknown, props: Record<string, any> | null, ...children: any[]): Element {
    return { type, key: props?.key, props: props || {}, children };
  },
  useState: <T>(value: T) => [value, () => {}],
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
    '@/lib/language': { useTranslation: () => ({ t: (s: string) => s }) },
    '@/lib/appearance': { useAppTheme: () => ({ isDark: false }) },
    '@/lib/map-theme': { MAP_STYLES: { light: {}, dark: {} } },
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
