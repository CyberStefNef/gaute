import { useEffect, useRef, type RefObject } from 'react';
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

export function createWebMap(
  container: HTMLElement,
  dark: boolean,
  { trackResize = true }: { trackResize?: boolean } = {},
) {
  const map = new Map({
    container,
    trackResize,
    style: createMapStyle(dark),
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
  const style = useOfflineMapStyle(dark);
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
