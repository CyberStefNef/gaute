import { useTranslation } from '@/lib/language';
import { useAppTheme } from '@/lib/appearance';
import { MAP_STYLES } from '@/lib/map-theme';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import {
  Map,
  Camera,
  GeoJSONSource,
  Layer,
  Marker,
  TransformRequestManager,
  type CameraRef,
} from '@maplibre/maplibre-react-native';
import type { RoutePlace, RoutePlan } from '@/lib/routes';
import { venuePlace } from '@/lib/routes';
import { MapZoomControls } from '@/components/map-zoom-controls';
export type RouteMapProps = {
  start: RoutePlace;
  end: RoutePlace;
  plan?: RoutePlan;
  onStop: (id: string) => void;
  onPick?: (position: { latitude: number; longitude: number }) => void;
  expanded?: boolean;
};
TransformRequestManager.addHeader({
  id: 'route-osm-identity',
  match: '^https://tile\\.openstreetmap\\.org/',
  name: 'User-Agent',
  value: 'Gaute/0.1.0 (personal city walking map)',
});
export default function RouteMap({ start, end, plan, onStop, onPick }: RouteMapProps) {
  const { t } = useTranslation();
  const { isDark } = useAppTheme();
  const style = MAP_STYLES[isDark ? 'dark' : 'light'];
  const camera = useRef<CameraRef>(null);
  const [zoom, setZoom] = useState(13);
  const fit = useCallback(() => {
    const coords = plan?.walk.coordinates || [
      [start.longitude, start.latitude],
      [end.longitude, end.latitude],
    ];
    camera.current?.fitBounds(
      [
        Math.min(...coords.map((c) => c[0])),
        Math.min(...coords.map((c) => c[1])),
        Math.max(...coords.map((c) => c[0])),
        Math.max(...coords.map((c) => c[1])),
      ],
      { padding: { top: 60, bottom: 32, left: 20, right: 60 }, duration: 450 },
    );
  }, [plan, start, end]);
  useEffect(() => {
    fit();
  }, [fit]);
  const points = [
    { place: start, label: 'A' },
    ...(plan?.stops || []).map((s, i) => ({
      place: venuePlace(s.venue),
      label: String(i + 1),
      venueId: s.venue.id,
    })),
    { place: end, label: 'B' },
  ];
  return (
    <View style={StyleSheet.absoluteFill} accessibilityLabel={t('Walking route map')}>
      <Map
        onPress={(event) => {
          const [longitude, latitude] = event.nativeEvent.lngLat;
          onPick?.({ latitude, longitude });
        }}
        onRegionDidChange={(event) => {
          setZoom(event.nativeEvent.zoom);
        }}
        mapStyle={style}
        style={{ flex: 1 }}
        onDidFinishLoadingMap={fit}
        attributionPosition={{ bottom: 4, left: 4 }}
      >
        <Camera
          ref={camera}
          initialViewState={{ center: [start.longitude, start.latitude], zoom: 13 }}
        />
        {plan && (
          <GeoJSONSource
            id="walking-route"
            data={{
              type: 'Feature',
              properties: {},
              geometry: { type: 'LineString', coordinates: plan.walk.coordinates },
            }}
          >
            <Layer
              id="walking-line-outline"
              type="line"
              paint={{ 'line-color': '#FFFFFF', 'line-width': 8 }}
            />
            <Layer
              id="walking-line"
              type="line"
              paint={{ 'line-color': '#2679DC', 'line-width': 5 }}
            />
          </GeoJSONSource>
        )}
        {points.map((p) => (
          <Marker
            key={p.label + '-' + p.place.id}
            id={'route-' + p.label + '-' + p.place.id}
            lngLat={[p.place.longitude, p.place.latitude]}
            onPress={(event) => {
              event.stopPropagation();
              if (onPick) onPick({ latitude: p.place.latitude, longitude: p.place.longitude });
              else if ('venueId' in p) onStop(p.venueId);
            }}
          >
            <View
              accessible
              accessibilityLabel={p.label + ': ' + p.place.name}
              style={{
                minWidth: 32,
                height: 32,
                borderRadius: 16,
                borderWidth: 2,
                borderColor: 'white',
                backgroundColor: p.label === 'A' || p.label === 'B' ? '#2679DC' : '#6A0DAD',
                alignItems: 'center',
                justifyContent: 'center',
                elevation: 3,
              }}
            >
              <Text style={{ color: 'white', fontWeight: '700' }}>{p.label}</Text>
            </View>
          </Marker>
        ))}
      </Map>
      <MapZoomControls
        canZoomIn={zoom < 19}
        canZoomOut={zoom > 1}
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
