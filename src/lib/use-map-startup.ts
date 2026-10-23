import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  automatic,
  setCity,
  setFocus,
  setPosition,
}: {
  automatic: boolean;
  setCity: (city: CityId) => void;
  setFocus: (focus: MapFocus) => void;
  setPosition: (position: Position) => void;
}) {
  const citiesRevision = useCitiesRevision();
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
        setFocus(remembered);
      }
    }
    void start();
    if (automatic && !choice.current.interacted) {
      // Independent prefetch with existing permission; no prompt or disk wait.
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
    }
    return () => {
      active = false;
    };
  }, [automatic, setCity, setFocus, setPosition, citiesRevision]);
  return useMemo(
    () => ({ loaded: true, initialView, interact, rememberView }),
    [initialView, interact, rememberView],
  );
}
