import { useTranslation } from '@/lib/language';
import { useAppTheme } from '@/lib/appearance';
import React, { useEffect, useRef } from 'react';
import type { Map, Marker } from 'maplibre-gl';
import { View } from 'react-native';
import {
  createWebMap,
  addWebMarker,
  drawWalk,
  fitWebBounds,
  useWebMapStyle,
} from '@/lib/web-map.web';
import { useWebMapZoomControls } from './web-map-zoom-controls.web';
import { queueMarkers } from '@/lib/queue-route';
import type { QueueRouteMapProps } from './queue-route-map';

export default function QueueRouteMap({
  visits,
  walk,
  currentVenueId,
  onVisit,
  expanded = false,
}: QueueRouteMapProps) {
  const { t } = useTranslation(),
    { isDark } = useAppTheme();
  const initialDark = useRef(isDark);
  const root = useRef<HTMLDivElement>(null),
    map = useRef<Map | null>(null),
    callback = useRef(onVisit);
  useEffect(() => {
    callback.current = onVisit;
  }, [onVisit]);
  useEffect(() => {
    if (!root.current) return;
    const m = createWebMap(root.current, initialDark.current);
    map.current = m;
    const observer = new ResizeObserver(() => m.resize());
    observer.observe(root.current);
    return () => {
      observer.disconnect();
      m.remove();
      map.current = null;
    };
  }, []);
  useWebMapStyle(map, isDark);
  const geometry = JSON.stringify(
    walk?.coordinates ??
      visits
        .filter((v) => v.latitude !== null && v.longitude !== null)
        .map((v) => [v.longitude, v.latitude]),
  );
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const draw = () => drawWalk(m, walk?.coordinates ?? []);
    m.on('style.load', draw);
    if (m.isStyleLoaded()) draw();
    return () => {
      m.off('style.load', draw);
    };
  }, [walk]);
  useEffect(() => {
    if (map.current) fitWebBounds(map.current, JSON.parse(geometry));
  }, [geometry]);
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const markers: Marker[] = [];
    for (const marker of queueMarkers(visits)) {
      const current = marker.visits.some((v) => v.venueId === currentVenueId),
        done = marker.visits.every((v) => v.beers.every((b) => b.done));
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = marker.visits
        .map((v) => v.number + (v.beers.every((b) => b.done) ? '✓' : ''))
        .join(' · ');
      button.setAttribute(
        'aria-label',
        marker.visits
          .map(
            (v) =>
              v.number +
              ': ' +
              v.name +
              (v.venueId === currentVenueId ? t(', meeting point') : '') +
              (v.beers.every((b) => b.done) ? t(', done') : ''),
          )
          .join('; '),
      );
      Object.assign(button.style, {
        minWidth: '34px',
        height: '34px',
        padding: '0 7px',
        whiteSpace: 'nowrap',
        borderRadius: '17px',
        border: current ? '3px solid #6A0DAD' : '2px solid white',
        background: current ? '#FFD700' : done ? '#75647D' : '#6A0DAD',
        color: current ? '#6A0DAD' : 'white',
        fontWeight: '700',
        cursor: 'pointer',
        boxShadow: current ? '0 0 0 3px #FFD70066' : '0 2px 5px #0003',
      });
      button.onclick = () =>
        callback.current(
          marker.visits.find((v) => v.beers.some((b) => !b.done)) || marker.visits[0],
        );
      markers.push(addWebMarker(m, button, marker.latitude, marker.longitude));
    }
    return () => markers.forEach((marker) => marker.remove());
  }, [visits, currentVenueId, t]);
  useEffect(() => {
    if (expanded) map.current?.scrollZoom.enable();
    else map.current?.scrollZoom.disable();
  }, [expanded]);
  const zoomControls = useWebMapZoomControls({ map });
  return (
    <View className="absolute inset-0">
      <div
        ref={root}
        aria-label={t('Queue route map')}
        style={{ position: 'absolute', inset: 0, zIndex: 0 }}
      />
      {zoomControls}
    </View>
  );
}
