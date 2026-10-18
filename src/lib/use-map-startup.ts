import { useCallback, useEffect, useRef, useState } from 'react';
import { getPositionIfGranted, type Position } from './location';
import { cityAtPosition, type CityId } from './cities';
import { readState, writeState } from './storage';
import {
  cityMapView,
  ipHintCity,
  MapStartupPriority,
  rememberedMapView,
  savedMapView,
  type MapFocus,
  type MapView,
} from './map-startup';

const IP_HINT_URL = 'https://ipwho.is/?fields=success,latitude,longitude,country_code';

export function useMapStartup({
  ready,
  automatic,
  setCity,
  setFocus,
  setPosition,
}: {
  ready: boolean;
  automatic: boolean;
  setCity: (city: CityId) => void;
  setFocus: (focus: MapFocus) => void;
  setPosition: (position: Position) => void;
}) {
  const [loaded, setLoaded] = useState(false);
  const [initialView, setInitialView] = useState<MapView | null>(null);
  const choice = useRef(new MapStartupPriority());
  const ipRequest = useRef<AbortController | null>(null);
  const writes = useRef(Promise.resolve());
  const interact = useCallback(() => {
    choice.current.interact();
    ipRequest.current?.abort();
  }, []);
  const rememberView = useCallback((view: MapView) => {
    if (!choice.current.interacted || !savedMapView(view)) return;
    setInitialView(view);
    writes.current = writes.current
      .catch(() => {})
      .then(() => writeState('map-view', view))
      .catch(() => {});
  }, []);
  useEffect(() => {
    if (!ready) return;
    let active = true;
    let deadline: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();
    ipRequest.current = controller;
    if (!automatic) choice.current.interact();
    async function start() {
      const [map, city] = await Promise.all([
        readState('map-view').catch(() => null),
        readState('city').catch(() => null),
      ]);
      if (!active) return;
      const remembered = rememberedMapView(map, city);
      if (remembered) {
        choice.current.accept('saved');
        setInitialView(remembered);
      }
      setLoaded(true);
      if (!automatic || choice.current.interacted) return;
      // Existing permission only: startup never opens a native/browser prompt.
      void getPositionIfGranted()
        .then((position) => {
          if (!active || !position) return;
          setPosition(position);
          const nearby = cityAtPosition(position);
          if (!nearby || !choice.current.accept('location')) return;
          controller.abort();
          setCity(nearby.id);
          const view = cityMapView(nearby.id);
          setInitialView(view);
          setFocus(view);
        })
        .catch(() => {});
      if (remembered) return;
      // The public endpoint resolves the requesting device's IP on native/web.
      // Never send GPS, an identifier, or a search query, and never block the map.
      deadline = setTimeout(() => controller.abort(), 2500);
      void fetch(IP_HINT_URL, {
        signal: controller.signal,
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
      })
        .then((response) => (response.ok ? response.json() : null))
        .then((value) => {
          if (!active || controller.signal.aborted) return;
          const hinted = ipHintCity(value);
          if (!hinted || !choice.current.accept('ip')) return;
          const view = cityMapView(hinted);
          setCity(hinted);
          setInitialView(view);
          setFocus(view);
        })
        .catch(() => {})
        .finally(() => clearTimeout(deadline));
    }
    void start();
    return () => {
      active = false;
      controller.abort();
      clearTimeout(deadline);
    };
  }, [ready, automatic, setCity, setFocus, setPosition]);
  return { loaded, initialView, interact, rememberView };
}
