import type { LayerSpecification, StyleSpecification } from '@maplibre/maplibre-react-native';
import { useMemo } from 'react';
import { mapIds } from './map-download-schema';
import { offlineMaps, useOfflineMaps } from './offline-maps';
import mapLayers from './map-layers.json';
import { mapFiles } from './map-files';
import type { SavedMaps } from './map-downloads';

type MapStyle = Pick<StyleSpecification, 'version' | 'sources' | 'layers' | 'glyphs' | 'sprite'>;
export function createMapStyle(
  dark: boolean,
  data: SavedMaps = offlineMaps.getSnapshot(),
): MapStyle {
  const manifest = data.shared ?? data.manifest;
  const resources = manifest && mapFiles.resourcesURL(manifest, !!data.shared).replace(/\/$/, '');
  const style: MapStyle = {
    version: 8,
    sources: {},
    layers: [
      {
        id: 'background',
        type: 'background',
        paint: { 'background-color': dark ? '#151019' : '#FAF8FC' },
      },
    ],
  };
  if (!resources) return style;
  style.glyphs = resources + '/fonts/{fontstack}/{range}.pbf';
  style.sprite = resources + '/sprites/' + (dark ? 'dark' : 'light');
  for (const id of mapIds(data)) {
    const installed = id === 'overview' ? data.shared?.overview : data.cities[id];
    const file =
      installed ?? (id === 'overview' ? data.manifest?.overview : data.manifest?.cities[id]);
    if (!file) continue;
    const url = mapFiles.sourceURL(file, !!installed);
    style.sources[id] = {
      type: 'vector',
      url,
      attribution: '© OpenStreetMap contributors · Protomaps',
    };
    for (const layer of mapLayers[dark ? 'dark' : 'light']) {
      if (layer.type === 'background') continue;
      const minzoom = Math.max(layer.minzoom ?? 0, id === 'overview' ? 0 : 9);
      const maxzoom = id === 'overview' ? Math.min(layer.maxzoom ?? 24, 9) : (layer.maxzoom ?? 24);
      if (minzoom >= maxzoom) continue;
      style.layers.push({
        ...layer,
        id: id + '-' + layer.id,
        source: id,
        minzoom,
        maxzoom,
      } as LayerSpecification);
    }
  }
  return style;
}

export function useOfflineMapStyle(dark: boolean) {
  const state = useOfflineMaps();
  // Progress does not rebuild a running map. Only published data changes do.
  return useMemo(
    () =>
      createMapStyle(dark, {
        manifest: state.manifest,
        shared: state.shared,
        cities: state.cities,
      }),
    [dark, state.manifest, state.shared, state.cities],
  );
}
