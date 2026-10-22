import { useTranslation } from '@/lib/language';
import { useAppTheme } from '@/lib/appearance';
import { useOfflineMapStyle } from '@/lib/map-theme';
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
import { queueMarkers, type QueueVisit } from '@/lib/queue-route';
import { cityForRoutePlace, type WalkingRoute } from '@/lib/routes';
import { MapZoomControls } from '@/components/map-zoom-controls';
import { MapLoadStatus } from './map-load-status';
export type QueueRouteMapProps = {
  visits: QueueVisit[];
  walk?: WalkingRoute;
  currentVenueId?: string;
  onVisit: (visit: QueueVisit) => void;
  expanded?: boolean;
};

export default function QueueRouteMap({
  visits,
  walk,
  currentVenueId,
  onVisit,
}: QueueRouteMapProps) {
  const { t } = useTranslation();
  const { isDark } = useAppTheme();
  const style = useOfflineMapStyle(isDark);
  const [cameraReady, setCameraReady] = useState(false);
  const camera = useRef<CameraRef>(null),
    mapped = visits.filter((v) => v.latitude !== null && v.longitude !== null);
  const geometry = JSON.stringify(
    walk?.coordinates || mapped.map((v) => [v.longitude, v.latitude]),
  );
  const fit = useCallback(() => {
    const coords = JSON.parse(geometry) as [number, number][];
    if (!coords.length) return;
    if (coords.every((c) => c[0] === coords[0][0] && c[1] === coords[0][1]))
      camera.current?.jumpTo({ center: coords[0], zoom: 16 });
    else
      camera.current?.fitBounds(
        [
          Math.min(...coords.map((c) => c[0])),
          Math.min(...coords.map((c) => c[1])),
          Math.max(...coords.map((c) => c[0])),
          Math.max(...coords.map((c) => c[1])),
        ],
        { padding: { top: 60, bottom: 32, left: 20, right: 60 }, duration: 350 },
      );
  }, [geometry]);
  useEffect(() => {
    if (cameraReady) fit();
  }, [fit, cameraReady]);
  const [zoom, setZoom] = useState(14);
  const first = mapped[0];
  if (!first) return null;
  return (
    <View style={StyleSheet.absoluteFill} accessibilityLabel={t('Queue route map')}>
      {Object.keys(style.sources).length > 0 && (
        <Map
          onRegionDidChange={(event) => setZoom(event.nativeEvent.zoom)}
          mapStyle={style}
          style={{ flex: 1 }}
          onDidFinishLoadingStyle={() => setCameraReady(true)}
          attributionPosition={{ bottom: 4, left: 4 }}
        >
          <Camera
            ref={camera}
            initialViewState={{ center: [first.longitude!, first.latitude!], zoom: 14 }}
          />
          {walk && walk.coordinates.length > 1 && (
            <GeoJSONSource
              id="queue-route"
              data={{
                type: 'Feature',
                properties: {},
                geometry: { type: 'LineString', coordinates: walk.coordinates },
              }}
            >
              <Layer
                id="queue-route-outline"
                type="line"
                paint={{ 'line-color': 'white', 'line-width': 8 }}
              />
              <Layer
                id="queue-route-line"
                type="line"
                paint={{ 'line-color': '#2679DC', 'line-width': 5 }}
              />
            </GeoJSONSource>
          )}
          {queueMarkers(visits).map((marker) => {
            const current = marker.visits.some((v) => v.venueId === currentVenueId),
              done = marker.visits.every((v) => v.beers.every((b) => b.done)),
              label = marker.visits
                .map((v) => v.number + (v.beers.every((b) => b.done) ? '✓' : ''))
                .join(' · '),
              description = marker.visits
                .map(
                  (v) =>
                    v.number +
                    ': ' +
                    v.name +
                    (v.venueId === currentVenueId ? t(', meeting point') : '') +
                    (v.beers.every((b) => b.done) ? t(', done') : ''),
                )
                .join('; ');
            return (
              <Marker
                key={marker.latitude + ',' + marker.longitude}
                id={'queue-' + marker.latitude + ',' + marker.longitude}
                lngLat={[marker.longitude, marker.latitude]}
                onPress={() =>
                  onVisit(
                    marker.visits.find((v) => v.beers.some((b) => !b.done)) || marker.visits[0],
                  )
                }
              >
                <View
                  accessible
                  accessibilityLabel={description}
                  style={{
                    minWidth: 34,
                    height: 34,
                    paddingHorizontal: 7,
                    borderRadius: 17,
                    borderWidth: current ? 3 : 2,
                    borderColor: current ? '#6A0DAD' : 'white',
                    backgroundColor: current ? '#FFD700' : done ? '#75647D' : '#6A0DAD',
                    alignItems: 'center',
                    justifyContent: 'center',
                    elevation: 3,
                  }}
                >
                  <Text style={{ color: current ? '#6A0DAD' : 'white', fontWeight: '700' }}>
                    {label}
                  </Text>
                </View>
              </Marker>
            );
          })}
        </Map>
      )}
      <MapLoadStatus
        city={
          cityForRoutePlace({
            latitude: first.latitude!,
            longitude: first.longitude!,
            city: first.city,
          })?.id
        }
      />
      <MapZoomControls
        canZoomIn={cameraReady && zoom < 19}
        canZoomOut={cameraReady && zoom > 1}
        onZoomIn={() => {
          const next = Math.min(19, zoom + 1);
          setZoom(next);
          camera.current?.zoomTo(next, { duration: 250 });
        }}
        onZoomOut={() => {
          const next = Math.max(1, zoom - 1);
          setZoom(next);
          camera.current?.zoomTo(next, { duration: 250 });
        }}
      />
    </View>
  );
}
