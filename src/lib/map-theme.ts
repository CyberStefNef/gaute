import type { LayerSpecification, StyleSpecification } from '@maplibre/maplibre-react-native';
import { useMemo } from 'react';
import { mapIds } from './map-download-schema';
import { offlineMaps, useOfflineMaps } from './offline-maps';
import mapLayers from './map-layers.json';
import { mapFiles } from './map-files';
import { selectedMapAsset, selectedMapResources, type SavedMaps } from './map-downloads';

type MapStyle = Pick<StyleSpecification, 'version' | 'sources' | 'layers' | 'glyphs' | 'sprite'>;
export function createMapStyle(
  dark: boolean,
  data: SavedMaps & { online?: boolean } = offlineMaps.getSnapshot(),
): MapStyle {
  const shared = selectedMapResources(data, data.online);
  const resources =
    shared && mapFiles.resourcesURL(shared.manifest, shared.installed).replace(/\/$/, '');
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
    const selected = selectedMapAsset(data, id, data.online);
    if (!selected) continue;
    const url = mapFiles.sourceURL(selected.asset, selected.installed);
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
        cleanup: state.cleanup,
        online: state.online,
      }),
    [dark, state.manifest, state.shared, state.cities, state.cleanup, state.online],
  );
}
