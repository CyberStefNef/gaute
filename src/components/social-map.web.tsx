import { useEffect, useRef, useState } from 'react';
import type { Map, GeoJSONSource } from 'maplibre-gl';
import { View } from 'react-native';
import { useAppTheme } from '@/lib/appearance';
import { createWebMap, fitWebBounds, useWebMapStyle } from '@/lib/web-map.web';
import { socialMapFeatures } from '@/lib/social-map-data';
import type { SocialMapProps } from './social-map-style';
import { MapLoadStatus } from './map-load-status';
export default function SocialMap({
  points,
  onSelect,
  heatmap = false,
  cluster = true,
}: SocialMapProps) {
  const { isDark } = useAppTheme(),
    initialDark = useRef(isDark),
    root = useRef<HTMLDivElement>(null),
    map = useRef<Map | null>(null),
    callback = useRef(onSelect);
  const [rendered, setRendered] = useState(false);
  useEffect(() => {
    callback.current = onSelect;
  }, [onSelect]);
  useEffect(() => {
    if (!root.current) return;
    const m = createWebMap(root.current, initialDark.current);
    map.current = m;
    const ready = () => setRendered(true);
    m.on('idle', ready);
    const observer = new ResizeObserver(() => m.resize());
    observer.observe(root.current);
    m.on('click', 'social-place-circles', (event) => {
      const feature = event.features?.[0];
      if (feature?.properties.cluster && feature.geometry.type === 'Point')
        m.easeTo({ center: feature.geometry.coordinates as [number, number], zoom: 15 });
      else if (typeof feature?.properties.venueId === 'string')
        callback.current(feature.properties.venueId);
    });
    return () => {
      observer.disconnect();
      m.off('idle', ready);
      m.remove();
      map.current = null;
    };
  }, []);
  useWebMapStyle(map, isDark);
  const data = JSON.stringify(socialMapFeatures(points));
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const features = JSON.parse(data) as ReturnType<typeof socialMapFeatures>;
    const draw = () => {
      if (!m.getSource('social-places'))
        m.addSource('social-places', {
          type: 'geojson',
          data: features,
          cluster: cluster && !heatmap,
          clusterRadius: 45,
          clusterMaxZoom: 14,
        });
      else (m.getSource('social-places') as GeoJSONSource).setData(features);
      if (heatmap && !m.getLayer('community-heat'))
        m.addLayer({
          id: 'community-heat',
          type: 'heatmap',
          source: 'social-places',
          paint: {
            'heatmap-weight': ['/', ['get', 'count'], 4],
            'heatmap-radius': 30,
            'heatmap-opacity': 0.65,
          },
        });
      if (!m.getLayer('social-place-circles'))
        m.addLayer({
          id: 'social-place-circles',
          type: 'circle',
          source: 'social-places',
          paint: {
            'circle-color': [
              'case',
              ['==', ['get', 'kind'], 'destination'],
              '#2679DC',
              ['==', ['get', 'kind'], 'untried'],
              '#9A8FA6',
              '#6A0DAD',
            ],
            'circle-radius': heatmap
              ? 6
              : ['case', ['has', 'point_count'], 18, ['==', ['get', 'kind'], 'untried'], 6, 13],
            'circle-stroke-width': ['case', ['==', ['get', 'kind'], 'untried'], 1, 2],
            'circle-stroke-color': '#FFFFFF',
          },
        });
      if (!heatmap && !m.getLayer('social-place-count'))
        m.addLayer({
          id: 'social-place-count',
          type: 'symbol',
          source: 'social-places',
          layout: {
            'text-field': [
              'case',
              ['==', ['get', 'kind'], 'untried'],
              '',
              ['to-string', ['coalesce', ['get', 'point_count'], ['get', 'count'], 1]],
            ],
            'text-font': ['Noto Sans Regular'],
            'text-size': 12,
            'text-allow-overlap': true,
          },
          paint: { 'text-color': '#FFFFFF' },
        });
      fitWebBounds(
        m,
        features.features.map((feature) => feature.geometry.coordinates),
        14,
      );
    };
    m.on('style.load', draw);
    if (m.isStyleLoaded()) draw();
    return () => {
      m.off('style.load', draw);
    };
  }, [data, heatmap, cluster]);
  return (
    <View className="flex-1">
      <div ref={root} style={{ position: 'absolute', inset: 0 }} />
      <MapLoadStatus rendering={!rendered} />
    </View>
  );
}
