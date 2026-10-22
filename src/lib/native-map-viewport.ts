import type { Bounds } from './map-points';
import type { MapView } from './map-startup';

export type MapViewport = { zoom: number; bounds?: Bounds };

/** Bound the first marker render before MapLibre delivers its camera events. */
export function initialMapBounds(
  view: MapView | null | undefined,
  size: { width: number; height: number },
): Bounds | undefined {
  if (!view || size.width <= 0 || size.height <= 0) return undefined;
  const world = 512 * 2 ** view.zoom;
  const sine = Math.sin((Math.max(-85.051129, Math.min(85.051129, view.latitude)) * Math.PI) / 180);
  const centerY = 0.5 - Math.log((1 + sine) / (1 - sine)) / (4 * Math.PI);
  const latitude = (y: number) =>
    (Math.atan(Math.sinh(Math.PI * (1 - 2 * Math.max(0, Math.min(1, y))))) * 180) / Math.PI;
  const longitudeRadius = (size.width / (2 * world)) * 360;
  return [
    Math.max(-180, view.longitude - longitudeRadius),
    latitude(centerY + size.height / (2 * world)),
    Math.min(180, view.longitude + longitudeRadius),
    latitude(centerY - size.height / (2 * world)),
  ];
}

/** Update bubbles during gestures without reconciling native markers every frame. */
export function createMapViewportUpdates(publish: (view: MapViewport) => void) {
  let lastPublished = -Infinity;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: MapViewport | undefined;
  let previous: MapViewport | undefined;
  const cancel = () => {
    clearTimeout(timer);
    timer = undefined;
    pending = undefined;
  };
  const flush = () => {
    const view = pending;
    cancel();
    if (!view) return;
    if (
      previous?.zoom === view.zoom &&
      (previous.bounds === view.bounds ||
        (previous.bounds &&
          view.bounds?.every((edge, index) => edge === previous?.bounds?.[index])))
    )
      return;
    previous = view;
    lastPublished = Date.now();
    publish(view);
  };
  return {
    change(view: MapViewport, settled = false) {
      pending = { zoom: view.zoom, bounds: view.bounds };
      const remaining = 100 - (Date.now() - lastPublished);
      if (settled || remaining <= 0) flush();
      else timer ??= setTimeout(flush, remaining);
    },
    cancel,
  };
}
