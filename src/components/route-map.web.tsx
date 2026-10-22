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
import type { RouteMapProps } from './route-map';
import { venuePlace } from '@/lib/routes';

export default function RouteMap({
  start,
  end,
  plan,
  onStop,
  onPick,
  expanded = false,
}: RouteMapProps) {
  const { t } = useTranslation();
  const { isDark } = useAppTheme();
  const initialDark = useRef(isDark);
  const root = useRef<HTMLDivElement>(null),
    map = useRef<Map | null>(null);
  const callback = useRef(onStop),
    pick = useRef(onPick);
  useEffect(() => {
    callback.current = onStop;
    pick.current = onPick;
  }, [onStop, onPick]);
  useEffect(() => {
    if (!root.current) return;
    const m = createWebMap(root.current, initialDark.current);
    map.current = m;
    m.on('click', (event) =>
      pick.current?.({ latitude: event.lngLat.lat, longitude: event.lngLat.lng }),
    );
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
    plan?.walk.coordinates ?? [
      [start.longitude, start.latitude],
      [end.longitude, end.latitude],
    ],
  );
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const markers: Marker[] = [];
    const draw = () => drawWalk(m, plan?.walk.coordinates ?? []);
    m.on('style.load', draw);
    if (m.isStyleLoaded()) draw();
    const points = [
      { place: start, label: 'A', venueId: '' },
      ...(plan?.stops ?? []).map((s, i) => ({
        place: venuePlace(s.venue),
        label: String(i + 1),
        venueId: s.venue.id,
      })),
      { place: end, label: 'B', venueId: '' },
    ];
    for (const p of points) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = p.label;
      button.setAttribute('aria-label', p.label + ': ' + p.place.name);
      Object.assign(button.style, {
        width: '34px',
        height: '34px',
        borderRadius: '50%',
        border: '2px solid white',
        background: p.venueId ? '#6A0DAD' : '#2679DC',
        color: 'white',
        fontWeight: '700',
        cursor: 'pointer',
        boxShadow: '0 2px 5px #0003',
      });
      button.onclick = () => {
        if (pick.current)
          pick.current({ latitude: p.place.latitude, longitude: p.place.longitude });
        else if (p.venueId) callback.current(p.venueId);
      };
      markers.push(addWebMarker(m, button, p.place.latitude, p.place.longitude));
    }
    return () => {
      m.off('style.load', draw);
      markers.forEach((marker) => marker.remove());
    };
  }, [start, end, plan]);
  useEffect(() => {
    if (map.current) fitWebBounds(map.current, JSON.parse(geometry));
  }, [geometry]);
  useEffect(() => {
    if (root.current) root.current.style.cursor = onPick ? 'crosshair' : '';
  }, [onPick]);
  useEffect(() => {
    if (expanded) map.current?.scrollZoom.enable();
    else map.current?.scrollZoom.disable();
  }, [expanded]);
  const zoomControls = useWebMapZoomControls({ map });
  return (
    <View className="absolute inset-0">
      <div
        ref={root}
        aria-label={t('Walking route map')}
        style={{ position: 'absolute', inset: 0, zIndex: 0 }}
      />
      {zoomControls}
    </View>
  );
}
