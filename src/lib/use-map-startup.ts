import { useCallback, useEffect, useRef, useState } from 'react';
import { getPositionIfGranted, type Position } from './location';
import { cityAtPosition, type CityId } from './cities';
import { readState, writeState } from './storage';
import { useCitiesRevision } from './use-cities-revision';
import {
  cityMapView,
  MapStartupPriority,
  rememberedMapView,
  savedMapView,
  type MapFocus,
  type MapView,
} from './map-startup';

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
  const citiesRevision = useCitiesRevision();
  const [loaded, setLoaded] = useState(false);
  const [initialView, setInitialView] = useState<MapView | null>(null);
  const choice = useRef(new MapStartupPriority());
  const writes = useRef(Promise.resolve());
  const interact = useCallback(() => {
    choice.current.interact();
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
    if (!automatic) choice.current.interact();
    async function start() {
      const [map, city] = await Promise.all([
        readState('map-view').catch(() => null),
        readState('city').catch(() => null),
      ]);
      if (!active) return;
      const remembered = rememberedMapView(map, city);
      if (remembered && choice.current.accept('saved')) {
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
          setCity(nearby.id);
          const view = cityMapView(nearby.id);
          setInitialView(view);
          setFocus(view);
        })
        .catch(() => {});
      // Otherwise keep the supported-city overview. No IP geolocation service
      // is contacted; choosing a city or Near me is always available.
    }
    void start();
    return () => {
      active = false;
    };
  }, [ready, automatic, setCity, setFocus, setPosition, citiesRevision]);
  return { loaded, initialView, interact, rememberView };
}
