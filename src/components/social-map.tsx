import { useCallback, useEffect, useRef, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { Map, Camera, GeoJSONSource, Layer, type CameraRef } from '@maplibre/maplibre-react-native';
import { useOfflineMapStyle } from '@/lib/map-theme';
import { useAppTheme } from '@/lib/appearance';
import { socialMapFeatures } from '@/lib/social-map-data';
import type { SocialMapProps } from './social-map-style';
import { MapAttribution } from './map-attribution';
import { MapLoadStatus } from './map-load-status';
export default function SocialMap({
  points,
  onSelect,
  heatmap = false,
  cluster = true,
}: SocialMapProps) {
  const { isDark } = useAppTheme(),
    style = useOfflineMapStyle(isDark);
  const camera = useRef<CameraRef>(null),
    [ready, setReady] = useState(false);
  const positions = JSON.stringify(points.map((point) => [point.longitude, point.latitude]));
  const fit = useCallback(() => {
    const coordinates = JSON.parse(positions) as [number, number][];
    if (!coordinates.length) return;
    if (coordinates.length === 1) camera.current?.jumpTo({ center: coordinates[0], zoom: 14 });
    else
      camera.current?.fitBounds(
        [
          Math.min(...coordinates.map((p) => p[0])),
          Math.min(...coordinates.map((p) => p[1])),
          Math.max(...coordinates.map((p) => p[0])),
          Math.max(...coordinates.map((p) => p[1])),
        ],
        { padding: { top: 48, bottom: 32, left: 32, right: 32 }, duration: 0 },
      );
  }, [positions]);
  useEffect(() => {
    if (ready) fit();
  }, [ready, fit]);
  const first = points[0];
  if (!first) return null;
  return (
    <View style={StyleSheet.absoluteFill}>
      {Object.keys(style.sources).length > 0 ? (
        <Map
          style={{ flex: 1 }}
          mapStyle={style}
          onDidFinishLoadingStyle={() => setReady(true)}
          attribution={false}
        >
          <Camera
            ref={camera}
            initialViewState={{ center: [first.longitude, first.latitude], zoom: 14 }}
          />
          <GeoJSONSource
            id="social-places"
            data={socialMapFeatures(points)}
            cluster={cluster && !heatmap}
            clusterRadius={45}
            clusterMaxZoom={14}
            onPress={(event) => {
              const feature = event.nativeEvent.features[0];
              if (feature?.properties?.cluster && feature.geometry.type === 'Point')
                camera.current?.jumpTo({
                  center: feature.geometry.coordinates as [number, number],
                  zoom: 15,
                });
              else if (typeof feature?.properties?.venueId === 'string')
                onSelect(feature.properties.venueId);
            }}
          >
            {heatmap && (
              <Layer
                id="community-heat"
                type="heatmap"
                paint={{
                  'heatmap-weight': ['/', ['get', 'count'], 4],
                  'heatmap-radius': 30,
                  'heatmap-opacity': 0.65,
                }}
              />
            )}
            <Layer
              id="social-place-circles"
              type="circle"
              paint={{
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
              }}
            />
            {!heatmap && (
              <Layer
                id="social-place-count"
                type="symbol"
                layout={{
                  'text-field': [
                    'case',
                    ['==', ['get', 'kind'], 'untried'],
                    '',
                    ['to-string', ['coalesce', ['get', 'point_count'], ['get', 'count'], 1]],
                  ],
                  'text-font': ['Noto Sans Regular'],
                  'text-size': 12,
                  'text-allow-overlap': true,
                }}
                paint={{ 'text-color': '#FFFFFF' }}
              />
            )}
          </GeoJSONSource>
        </Map>
      ) : null}
      <MapAttribution />
      <MapLoadStatus />
    </View>
  );
}
