import {
  CITIES,
  CITY_IDS,
  cityAtPosition,
  isCityId,
  withinCity,
  type City,
  type CityId,
} from './cities';
import type { Venue } from './domain';

export type MapView = { latitude: number; longitude: number; zoom: number };
export type MapFocus = { latitude: number; longitude: number; zoom?: number };
export const CITY_AGGREGATE_ZOOM = 8;
export const CITY_OVERVIEW_ZOOM = 4;
export function supportedMapBounds(
  cities: readonly City[] = CITY_IDS.map((id) => CITIES[id]),
): [number, number, number, number] {
  if (!cities.length) throw new Error('Map coverage requires at least one city.');
  return [
    Math.min(...cities.map((city) => city.bounds[0])),
    Math.min(...cities.map((city) => city.bounds[1])),
    Math.max(...cities.map((city) => city.bounds[2])),
    Math.max(...cities.map((city) => city.bounds[3])),
  ];
}
export function cityMapView(city: CityId): MapView {
  return { ...CITIES[city].center, zoom: 12 };
}
export function savedMapView(value: unknown): MapView | null {
  if (!value || typeof value !== 'object') return null;
  const view = value as MapView;
  const [west, south, east, north] = supportedMapBounds();
  return Number.isFinite(view.latitude) &&
    Math.abs(view.latitude) <= 85.051129 &&
    Number.isFinite(view.longitude) &&
    Math.abs(view.longitude) <= 180 &&
    Number.isFinite(view.zoom) &&
    view.zoom >= 1 &&
    view.zoom <= 20 &&
    (view.zoom >= CITY_AGGREGATE_ZOOM
      ? CITY_IDS.some((id) => withinCity(view, id))
      : view.longitude >= west &&
        view.latitude >= south &&
        view.longitude <= east &&
        view.latitude <= north)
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

// Destinations remain navigable before prices arrive and with restrictive filters.
export function cityNavigationMarkers(venues: Venue[]): { city: CityId; count: number }[] {
  const counts = new Map(cityAggregates(venues).map(({ city, count }) => [city, count]));
  return CITY_IDS.map((city) => ({ city, count: counts.get(city) ?? 0 }));
}

export function cityFromMapFeatures(
  features: readonly Pick<GeoJSON.Feature, 'geometry' | 'properties'>[],
): CityId | undefined {
  for (const { geometry, properties } of features) {
    if (geometry?.type !== 'Point' || properties?.kind !== 'locality') continue;
    const [longitude, latitude] = geometry.coordinates;
    const names = [properties.name, properties['name:en'], properties.name2, properties.name3]
      .filter((name): name is string => typeof name === 'string')
      .map((name) => name.trim().toLocaleLowerCase());
    const city = CITY_IDS.find(
      (id) =>
        withinCity({ longitude, latitude }, id) &&
        [CITIES[id].name, CITIES[id].localName, ...(CITIES[id].aliases ?? [])].some((name) =>
          names.includes(name.toLocaleLowerCase()),
        ),
    );
    if (city) return city;
  }
}
