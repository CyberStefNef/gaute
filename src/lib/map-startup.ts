import { CITIES, CITY_IDS, cityAtPosition, isCityId, withinCity, type CityId } from './cities';
import type { Venue } from './domain';

export type MapView = { latitude: number; longitude: number; zoom: number };
export type MapFocus = { latitude: number; longitude: number; zoom?: number };
export const CITY_AGGREGATE_ZOOM = 8;
export const SUPPORTED_MAP_BOUNDS: [number, number, number, number] = [
  Math.min(...CITY_IDS.map((id) => CITIES[id].bounds[0])),
  Math.min(...CITY_IDS.map((id) => CITIES[id].bounds[1])),
  Math.max(...CITY_IDS.map((id) => CITIES[id].bounds[2])),
  Math.max(...CITY_IDS.map((id) => CITIES[id].bounds[3])),
];
export function cityMapView(city: CityId): MapView {
  return { ...CITIES[city].center, zoom: 12 };
}
export function savedMapView(value: unknown): MapView | null {
  if (!value || typeof value !== 'object') return null;
  const view = value as MapView;
  return Number.isFinite(view.latitude) &&
    Math.abs(view.latitude) <= 85.051129 &&
    Number.isFinite(view.longitude) &&
    Math.abs(view.longitude) <= 180 &&
    Number.isFinite(view.zoom) &&
    view.zoom >= 1 &&
    view.zoom <= 20 &&
    (view.zoom >= CITY_AGGREGATE_ZOOM
      ? CITY_IDS.some((id) => withinCity(view, id))
      : view.longitude >= SUPPORTED_MAP_BOUNDS[0] &&
        view.latitude >= SUPPORTED_MAP_BOUNDS[1] &&
        view.longitude <= SUPPORTED_MAP_BOUNDS[2] &&
        view.latitude <= SUPPORTED_MAP_BOUNDS[3])
    ? { latitude: view.latitude, longitude: view.longitude, zoom: view.zoom }
    : null;
}
export function locationMapFocus(position: {
  latitude: number;
  longitude: number;
}): MapFocus | null {
  return cityAtPosition(position) ? { ...position, zoom: 14 } : null;
}
export function rememberedMapView(view: unknown, city: unknown): MapView | null {
  return savedMapView(view) || (isCityId(city) ? cityMapView(city) : null);
}
// Higher-quality results may replace earlier guesses only before the user acts.
// This also protects search, deep links and manual navigation from late fixes.
export class MapStartupPriority {
  private priority = 0;
  interacted = false;
  accept(source: 'saved' | 'location'): boolean {
    const priority = { saved: 1, location: 2 }[source];
    if (this.interacted || priority <= this.priority) return false;
    this.priority = priority;
    return true;
  }
  interact() {
    this.interacted = true;
  }
}

export function cityAggregates(venues: Venue[]): { city: CityId; count: number }[] {
  const groups = new Map<CityId, Set<string>>();
  for (const venue of venues) {
    if (
      venue.latitude == null ||
      venue.longitude == null ||
      !Number.isFinite(venue.latitude) ||
      !Number.isFinite(venue.longitude)
    )
      continue;
    const point = { latitude: venue.latitude, longitude: venue.longitude };
    const city =
      venue.city && isCityId(venue.city) && withinCity(point, venue.city)
        ? CITIES[venue.city]
        : cityAtPosition(point);
    if (!city) continue;
    const ids = groups.get(city.id) || new Set<string>();
    ids.add(venue.id);
    groups.set(city.id, ids);
  }
  return CITY_IDS.flatMap((city) =>
    groups.has(city) ? [{ city, count: groups.get(city)!.size }] : [],
  );
}
