import React, { useCallback, useEffect, useRef } from 'react';
import { View } from 'react-native';
import type { Map } from 'maplibre-gl';
import { useAppTheme } from '@/lib/appearance';
import { createWebMap, addWebMarker, drawWalk, useWebMapStyle } from '@/lib/web-map.web';
import { fitCamera } from '@/lib/map-fit';
import type { LngLat } from '@/lib/routes';
import { useWebMapZoomControls } from './web-map-zoom-controls.web';
import type { JourneyMapProps, JourneyMarker } from './journey-map';

export default function JourneyMap({
  label,
  coordinates,
  walk,
  markers,
  onPick,
  expanded = false,
}: JourneyMapProps) {
  const { isDark } = useAppTheme();
  const initialDark = useRef(isDark);
  const root = useRef<HTMLDivElement>(null),
    map = useRef<Map | null>(null);
  const pick = useRef(onPick);
  useEffect(() => {
    pick.current = onPick;
  }, [onPick]);
  // Fit the stops as well as the walk, so every marker stays in view.
  const geometry = JSON.stringify([
    ...coordinates,
    ...markers.map((marker): LngLat => [marker.longitude, marker.latitude]),
  ]);
  const fitted = useRef(geometry);
  const fit = useCallback(() => {
    const current = map.current,
      element = root.current;
    if (!current || !element) return;
    const view = fitCamera(JSON.parse(fitted.current) as LngLat[], {
      width: element.clientWidth,
      height: element.clientHeight,
    });
    if (view) current.jumpTo(view);
  }, []);
  useEffect(() => {
    fitted.current = geometry;
    fit();
  }, [geometry, fit]);
  useEffect(() => {
    if (!root.current) return;
    const current = createWebMap(root.current, initialDark.current);
    map.current = current;
    current.on('click', (event) =>
      pick.current?.({ latitude: event.lngLat.lat, longitude: event.lngLat.lng }),
    );
    const observer = new ResizeObserver(() => {
      current.resize();
      // The first layout, or expanding the map, gives the route a new frame.
      fit();
    });
    observer.observe(root.current);
    return () => {
      observer.disconnect();
      current.remove();
      map.current = null;
    };
  }, [fit]);
  useWebMapStyle(map, isDark);
  useEffect(() => {
    const current = map.current;
    if (!current) return;
    const draw = () => drawWalk(current, walk ?? []);
    current.on('style.load', draw);
    if (current.isStyleLoaded()) draw();
    return () => {
      current.off('style.load', draw);
    };
  }, [walk]);
  const actions = useRef(markers);
  useEffect(() => {
    actions.current = markers;
  }, [markers]);
  // Callback changes must not replace focused DOM markers or reset their identity.
  const markerData = JSON.stringify(markers);
  useEffect(() => {
    const current = map.current;
    if (!current) return;
    const visible = JSON.parse(markerData) as Omit<JourneyMarker, 'onPress'>[];
    const placed = visible.map((marker) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = marker.label;
      button.setAttribute('aria-label', marker.description);
      const active = marker.kind === 'current';
      Object.assign(button.style, {
        minWidth: '34px',
        height: '34px',
        padding: '0 7px',
        whiteSpace: 'nowrap',
        borderRadius: '17px',
        border: active ? '3px solid #6A0DAD' : '2px solid white',
        background: active
          ? '#FFD700'
          : marker.kind === 'endpoint'
            ? '#2679DC'
            : marker.kind === 'done'
              ? '#75647D'
              : '#6A0DAD',
        color: active ? '#6A0DAD' : 'white',
        fontWeight: '700',
        cursor: 'pointer',
        boxShadow: active ? '0 0 0 3px #FFD70066' : '0 2px 5px #0003',
      });
      button.onclick = () => actions.current.find((item) => item.id === marker.id)?.onPress();
      return addWebMarker(current, button, marker.latitude, marker.longitude);
    });
    return () => placed.forEach((marker) => marker.remove());
  }, [markerData]);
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
      <div ref={root} aria-label={label} style={{ position: 'absolute', inset: 0, zIndex: 0 }} />
      {zoomControls}
    </View>
  );
}
