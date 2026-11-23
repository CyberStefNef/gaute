import { canonicalVenueId } from './venue-id';
import type { Venue } from './domain';
export type SocialMapPoint = {
  venueId: string;
  name: string;
  latitude: number;
  longitude: number;
  kind: 'visit' | 'destination' | 'mixed' | 'untried';
  count: number;
};
export function socialMapPoints(
  rows: readonly {
    venueId: string | null;
    venueName: string | null;
    kind: 'visit' | 'destination' | 'untried';
    count?: number;
  }[],
  venues: readonly Venue[],
): SocialMapPoint[] {
  const catalogue = new Map(venues.map((venue) => [venue.id, venue])),
    points = new Map<string, SocialMapPoint>();
  for (const row of rows) {
    if (!row.venueId) continue;
    const id = canonicalVenueId(row.venueId);
    const venue = catalogue.get(id);
    if (
      !venue ||
      venue.latitude == null ||
      venue.longitude == null ||
      !Number.isFinite(venue.latitude) ||
      !Number.isFinite(venue.longitude) ||
      Math.abs(venue.latitude) > 90 ||
      Math.abs(venue.longitude) > 180
    )
      continue;
    const existing = points.get(id);
    if (existing) {
      existing.count += row.count ?? 1;
      if (existing.kind !== row.kind) existing.kind = 'mixed';
    } else
      points.set(id, {
        venueId: id,
        name: row.venueName || venue.name,
        latitude: venue.latitude,
        longitude: venue.longitude,
        kind: row.kind,
        count: row.count ?? 1,
      });
  }
  return [...points.values()];
}
export function socialMapFeatures(
  points: readonly SocialMapPoint[],
): GeoJSON.FeatureCollection<GeoJSON.Point> {
  return {
    type: 'FeatureCollection',
    features: points.map((point) => ({
      type: 'Feature',
      id: point.venueId,
      properties: {
        venueId: point.venueId,
        name: point.name,
        kind: point.kind,
        count: point.count,
      },
      geometry: { type: 'Point', coordinates: [point.longitude, point.latitude] },
    })),
  };
}
