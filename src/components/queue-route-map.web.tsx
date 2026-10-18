import { useTranslation } from '@/lib/language';
import React, { useEffect, useRef } from 'react';
import * as L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { View } from 'react-native';
import { useLeafletZoomControls } from './leaflet-zoom-controls.web';
import { queueMarkers } from '@/lib/queue-route';
import type { QueueRouteMapProps } from './queue-route-map';
export default function QueueRouteMap({
  visits,
  walk,
  currentVenueId,
  onVisit,
  expanded = false,
}: QueueRouteMapProps) {
  const { t } = useTranslation();
  const root = useRef<HTMLDivElement>(null),
    map = useRef<L.Map | null>(null),
    markers = useRef<L.Layer[]>([]),
    lines = useRef<L.Layer[]>([]),
    callback = useRef(onVisit);
  useEffect(() => {
    callback.current = onVisit;
  }, [onVisit]);
  useEffect(() => {
    if (!root.current) return;
    const m = L.map(root.current, { zoomControl: false });
    m.attributionControl.setPrefix(false);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '© OpenStreetMap contributors',
      maxZoom: 19,
      referrerPolicy: 'strict-origin-when-cross-origin',
    }).addTo(m);
    map.current = m;
    const observer = new ResizeObserver(() => m.invalidateSize());
    observer.observe(root.current);
    return () => {
      observer.disconnect();
      m.remove();
      map.current = null;
    };
  }, []);
  const geometry = JSON.stringify(
    walk?.coordinates ||
      visits
        .filter((v) => v.latitude !== null && v.longitude !== null)
        .map((v) => [v.longitude, v.latitude]),
  );
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    lines.current.forEach((l) => l.remove());
    lines.current = [];
    if (walk && walk.coordinates.length > 1) {
      const coords = walk.coordinates.map(([lon, lat]) => L.latLng(lat, lon));
      lines.current = [
        L.polyline(coords, { color: 'white', weight: 8 }).addTo(m),
        L.polyline(coords, { color: '#2679DC', weight: 5 }).addTo(m),
      ];
    }
  }, [walk]);
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const coords = (JSON.parse(geometry) as [number, number][]).map(([lon, lat]) =>
      L.latLng(lat, lon),
    );
    if (coords.length)
      m.fitBounds(L.latLngBounds(coords), {
        paddingTopLeft: [20, 60],
        paddingBottomRight: [60, 32],
        maxZoom: 16,
      });
  }, [geometry]);
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    markers.current.forEach((l) => l.remove());
    markers.current = [];
    for (const marker of queueMarkers(visits)) {
      const current = marker.visits.some((v) => v.venueId === currentVenueId),
        done = marker.visits.every((v) => v.beers.every((b) => b.done)),
        button = document.createElement('button');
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
      L.DomEvent.disableClickPropagation(button);
      button.onclick = () =>
        callback.current(
          marker.visits.find((v) => v.beers.some((b) => !b.done)) || marker.visits[0],
        );
      markers.current.push(
        L.marker([marker.latitude, marker.longitude], {
          keyboard: false,
          icon: L.divIcon({
            html: button,
            className: 'queue-marker',
            iconSize: [34, 34],
            iconAnchor: [17, 17],
          }),
        }).addTo(m),
      );
    }
  }, [visits, currentVenueId, t]);
  useEffect(() => {
    if (expanded) map.current?.scrollWheelZoom.enable();
    else map.current?.scrollWheelZoom.disable();
  }, [expanded]);
  const zoomControls = useLeafletZoomControls({ map });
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
