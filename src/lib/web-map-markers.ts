import type { Marker } from 'maplibre-gl';

export type WebMapMarkers = Map<string, { revision: string; marker: Marker }>;
type MarkerSpec = { id: string; revision: string; create: () => Marker };

/** Panning or a price refresh must not detach unchanged, focused markers. */
export function reconcileWebMarkers(previous: WebMapMarkers, specs: MarkerSpec[]): WebMapMarkers {
  const next: WebMapMarkers = new Map();
  for (const spec of specs) {
    const old = previous.get(spec.id);
    if (old?.revision === spec.revision) next.set(spec.id, old);
    else {
      old?.marker.remove();
      next.set(spec.id, { revision: spec.revision, marker: spec.create() });
    }
  }
  for (const [id, entry] of previous) if (!next.has(id)) entry.marker.remove();
  return next;
}
