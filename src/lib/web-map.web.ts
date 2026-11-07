import { useEffect, useMemo, useRef, type RefObject } from 'react';
import {
  Map,
  Marker,
  LngLatBounds,
  setWorkerUrl,
  getVersion,
  addProtocol,
  type GeoJSONSource,
} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { Protocol } from 'pmtiles';
import { mapIds } from './map-download-schema';
import { offlineMaps } from './offline-maps';
import { createMapStyle, useOfflineMapStyle } from './map-theme';

setWorkerUrl(`/maplibre-worker.mjs?v=${getVersion()}`);
const protocol = new Protocol();
addProtocol('pmtiles', protocol.tile);
offlineMaps.subscribe(() => {
  for (const id of mapIds(offlineMaps.getSnapshot())) {
    const archive = offlineMaps.archive(id);
    if (archive) protocol.add(archive);
  }
});

function withWorldOverview(style: ReturnType<typeof createMapStyle>) {
  const overview = style.sources.overview;
  if (overview?.type !== 'vector' || !overview.url) return style;
  // Regional extracts retain the world's z0 tile, but finer tiles stop at the
  // extraction boundary. Keep its terrain underneath so zooming out never
  // exposes a rectangular hole. Explicit tiles avoid inheriting regional bounds
  // and maxzoom from the archive's TileJSON. This reuses the same offline file.
  const source = '__world-overview';
  return {
    ...style,
    sources: {
      ...style.sources,
      [source]: {
        type: 'vector' as const,
        tiles: [overview.url + '/{z}/{x}/{y}'],
        minzoom: 0,
        maxzoom: 0,
      },
    },
    layers: [
      ...style.layers.filter((layer) => layer.type === 'background'),
      ...style.layers.flatMap((layer) =>
        layer.type === 'fill' &&
        layer.source === 'overview' &&
        ['earth', 'landcover', 'water'].includes(layer['source-layer'] ?? '')
          ? [{ ...layer, id: source + '-' + layer.id, source }]
          : [],
      ),
      ...style.layers.filter((layer) => layer.type !== 'background'),
    ],
  };
}

export function createWebMap(
  container: HTMLElement,
  dark: boolean,
  { trackResize = true }: { trackResize?: boolean } = {},
) {
  const map = new Map({
    container,
    trackResize,
    style: withWorldOverview(createMapStyle(dark)),
    center: [10.75, 59.91],
    zoom: 6,
    minZoom: 2,
    maxZoom: 19,
    attributionControl: { compact: false },
    renderWorldCopies: false,
  });
  return map;
}

export function useWebMapStyle(map: RefObject<Map | null>, dark: boolean) {
  const sharedStyle = useOfflineMapStyle(dark);
  const style = useMemo(() => withWorldOverview(sharedStyle), [sharedStyle]);
  const applied = useRef(style);
  useEffect(() => {
    if (applied.current === style || !map.current) return;
    applied.current = style;
    map.current.setStyle(style, { diff: false });
  }, [map, style]);
}

export function addWebMarker(
  map: Map,
  element: HTMLElement,
  latitude: number,
  longitude: number,
  zIndex = 100,
) {
  // MapLibre translates every marker from the same origin. Keep custom marker
  // contents out of normal document flow, including buttons with nested badges.
  element.style.position = 'absolute';
  element.style.top = '0px';
  element.style.left = '0px';
  element.style.zIndex = String(zIndex);
  element.addEventListener('click', (event) => event.stopPropagation());
  return new Marker({ element, subpixelPositioning: true })
    .setLngLat([longitude, latitude])
    .addTo(map);
}

export function fitWebBounds(map: Map, coordinates: number[][], maxZoom = 16, animated = false) {
  if (!coordinates.length) return;
  const bounds = coordinates.reduce(
    (box, [longitude, latitude]) => box.extend([longitude, latitude]),
    new LngLatBounds(),
  );
  map.fitBounds(bounds, {
    padding: { top: 60, left: 45, right: 60, bottom: 90 },
    maxZoom,
    duration: animated ? 600 : 0,
  });
}

export function drawWalk(map: Map, coordinates: number[][]) {
  const data: GeoJSON.Feature<GeoJSON.LineString> = {
    type: 'Feature',
    properties: {},
    geometry: { type: 'LineString', coordinates },
  };
  const existing = map.getSource<GeoJSONSource>('walk');
  if (existing) existing.setData(data);
  else {
    map.addSource('walk', { type: 'geojson', data });
    map.addLayer({
      id: 'walk-outline',
      type: 'line',
      source: 'walk',
      paint: { 'line-color': 'white', 'line-width': 8 },
    });
    map.addLayer({
      id: 'walk-line',
      type: 'line',
      source: 'walk',
      paint: { 'line-color': '#2679DC', 'line-width': 5 },
    });
  }
}
