import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import {
  Map,
  Camera,
  GeoJSONSource,
  Layer,
  Marker,
  type CameraRef,
} from '@maplibre/maplibre-react-native';
import { useAppTheme } from '@/lib/appearance';
import { useOfflineMapStyle } from '@/lib/map-theme';
import type { CityId } from '@/lib/cities';
import type { LngLat } from '@/lib/routes';
import { MapZoomControls } from './map-zoom-controls';
import { MapLoadStatus } from './map-load-status';

export type JourneyMarker = {
  id: string;
  label: string;
  description: string;
  latitude: number;
  longitude: number;
  kind: 'endpoint' | 'stop' | 'current' | 'done';
  onPress: () => void;
};
export type JourneyMapProps = {
  label: string;
  coordinates: LngLat[];
  walk?: LngLat[];
  markers: JourneyMarker[];
  city?: CityId;
  onPick?: (position: { latitude: number; longitude: number }) => void;
  expanded?: boolean;
};
function journeyMarkerColors(kind: JourneyMarker['kind']) {
  return {
    background:
      kind === 'endpoint'
        ? '#2679DC'
        : kind === 'current'
          ? '#FFD700'
          : kind === 'done'
            ? '#75647D'
            : '#6A0DAD',
    foreground: kind === 'current' ? '#6A0DAD' : 'white',
    border: kind === 'current' ? '#6A0DAD' : 'white',
  };
}

export default function JourneyMap({
  label,
  coordinates,
  walk,
  markers,
  city,
  onPick,
}: JourneyMapProps) {
  const { isDark } = useAppTheme();
  const style = useOfflineMapStyle(isDark);
  const [ready, setReady] = useState(false);
  const [zoom, setZoom] = useState(13);
  const camera = useRef<CameraRef>(null);
  const geometry = JSON.stringify(coordinates);
  const fit = useCallback(() => {
    const points = JSON.parse(geometry) as LngLat[];
    if (!points.length) return;
    if (points.every(([x, y]) => x === points[0][0] && y === points[0][1]))
      camera.current?.jumpTo({ center: points[0], zoom: 16 });
    else
      camera.current?.fitBounds(
        [
          Math.min(...points.map(([x]) => x)),
          Math.min(...points.map(([, y]) => y)),
          Math.max(...points.map(([x]) => x)),
          Math.max(...points.map(([, y]) => y)),
        ],
        { padding: { top: 60, bottom: 32, left: 20, right: 60 }, duration: 450 },
      );
  }, [geometry]);
  useEffect(() => {
    if (ready) fit();
  }, [ready, fit]);
  const changeZoom = (delta: number) => {
    const next = Math.max(1, Math.min(19, zoom + delta));
    setZoom(next);
    camera.current?.zoomTo(next, { duration: 250 });
  };
  return (
    <View style={StyleSheet.absoluteFill} accessibilityLabel={label}>
      {Object.keys(style.sources).length > 0 && (
        <Map
          onPress={(event) => {
            const [longitude, latitude] = event.nativeEvent.lngLat;
            onPick?.({ latitude, longitude });
          }}
          onRegionDidChange={(event) => setZoom(event.nativeEvent.zoom)}
          mapStyle={style}
          style={{ flex: 1 }}
          onDidFinishLoadingStyle={() => setReady(true)}
          attributionPosition={{ bottom: 4, left: 4 }}
        >
          <Camera
            ref={camera}
            initialViewState={{ center: coordinates[0] ?? [10.75, 59.91], zoom: 13 }}
          />
          {walk && walk.length > 1 && (
            <GeoJSONSource
              id="journey-route"
              data={{
                type: 'Feature',
                properties: {},
                geometry: { type: 'LineString', coordinates: walk },
              }}
            >
              <Layer
                id="journey-route-outline"
                type="line"
                paint={{ 'line-color': 'white', 'line-width': 8 }}
              />
              <Layer
                id="journey-route-line"
                type="line"
                paint={{ 'line-color': '#2679DC', 'line-width': 5 }}
              />
            </GeoJSONSource>
          )}
          {markers.map((marker) => {
            const colors = journeyMarkerColors(marker.kind);
            return (
              <Marker
                key={marker.id}
                id={marker.id}
                lngLat={[marker.longitude, marker.latitude]}
                onPress={(event) => {
                  event.stopPropagation();
                  marker.onPress();
                }}
              >
                <View
                  accessible
                  accessibilityLabel={marker.description}
                  style={{
                    minWidth: 34,
                    height: 34,
                    paddingHorizontal: 7,
                    borderRadius: 17,
                    borderWidth: marker.kind === 'current' ? 3 : 2,
                    borderColor: colors.border,
                    backgroundColor: colors.background,
                    alignItems: 'center',
                    justifyContent: 'center',
                    elevation: 3,
                  }}
                >
                  <Text style={{ color: colors.foreground, fontWeight: '700' }}>
                    {marker.label}
                  </Text>
                </View>
              </Marker>
            );
          })}
        </Map>
      )}
      <MapLoadStatus city={city} />
      <MapZoomControls
        canZoomIn={ready && zoom < 19}
        canZoomOut={ready && zoom > 1}
        onZoomIn={() => changeZoom(1)}
        onZoomOut={() => changeZoom(-1)}
      />
    </View>
  );
}
