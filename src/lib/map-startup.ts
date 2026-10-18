import { CITIES, CITY_IDS, cityAtPosition, isCityId, type CityId } from './cities';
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
    view.zoom <= 20
    ? { latitude: view.latitude, longitude: view.longitude, zoom: view.zoom }
    : null;
}
export function rememberedMapView(view: unknown, city: unknown): MapView | null {
  return savedMapView(view) || (isCityId(city) ? cityMapView(city) : null);
}
export function ipHintCity(value: unknown): CityId | null {
  if (!value || typeof value !== 'object') return null;
  const hint = value as {
    success?: boolean;
    latitude?: unknown;
    longitude?: unknown;
    country_code?: unknown;
  };
  if (
    hint.success !== true ||
    typeof hint.latitude !== 'number' ||
    typeof hint.longitude !== 'number'
  )
    return null;
  const city = cityAtPosition({ latitude: hint.latitude, longitude: hint.longitude });
  const country = city?.id === 'oslo' ? 'NO' : city?.id === 'gothenburg' ? 'SE' : 'DK';
  return city && hint.country_code === country ? city.id : null;
}

// Higher-quality results may replace earlier guesses only before the user acts.
// This also protects search, deep links and manual navigation from late fixes.
export class MapStartupPriority {
  private priority = 0;
  interacted = false;
  accept(source: 'saved' | 'ip' | 'location'): boolean {
    const priority = { ip: 1, saved: 2, location: 3 }[source];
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
    const city = cityAtPosition({ latitude: venue.latitude, longitude: venue.longitude });
    if (!city) continue;
    const ids = groups.get(city.id) || new Set<string>();
    ids.add(venue.id);
    groups.set(city.id, ids);
  }
  return CITY_IDS.flatMap((city) =>
    groups.has(city) ? [{ city, count: groups.get(city)!.size }] : [],
  );
}
