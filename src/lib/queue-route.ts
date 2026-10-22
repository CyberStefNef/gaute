import type { PlannedBeer, Venue } from './domain';
import {
  cityForRoutePlace,
  type RoutePlace,
  type WalkingClient,
  type WalkingRoute,
} from './routes';
import type { CityId } from './cities';

export type QueueVisit = {
  key: string;
  number: number;
  venueId: string;
  name: string;
  address: string;
  latitude: number | null;
  longitude: number | null;
  city?: CityId;
  beers: PlannedBeer[];
};
export function queueVisits(plan: PlannedBeer[], venues: Venue[]): QueueVisit[] {
  const byId = new Map(venues.map((venue) => [venue.id, venue])),
    visits: QueueVisit[] = [];
  for (const beer of plan) {
    const venue = byId.get(beer.venueId),
      venueId = beer.venueId;
    const previous = visits[visits.length - 1];
    if (previous?.venueId === venueId) {
      previous.beers.push(beer);
      continue;
    }
    const point =
      venue?.latitude != null && venue.longitude != null
        ? { latitude: venue.latitude, longitude: venue.longitude, city: venue.city }
        : undefined;
    const city = point && cityForRoutePlace(point)?.id;
    visits.push({
      key: beer.id,
      number: visits.length + 1,
      venueId,
      name: venue?.name || beer.venue,
      address: venue?.address || '',
      latitude: city ? point!.latitude : null,
      longitude: city ? point!.longitude : null,
      ...(city ? { city } : {}),
      beers: [beer],
    });
  }
  return visits;
}
// Excludes notes, votes, completion and display names: these cannot change a walk.
export function queueRouteKey(visits: QueueVisit[]): string {
  return JSON.stringify(
    visits
      .filter((v) => v.latitude !== null && v.longitude !== null)
      .map((v) => [v.venueId, v.latitude, v.longitude, v.city]),
  );
}
export function queueRoutePoints(key: string): RoutePlace[] {
  return (JSON.parse(key) as [string, number, number, CityId?][]).map(
    ([id, latitude, longitude, city]) => ({
      id,
      name: id,
      latitude,
      longitude,
      ...(typeof city === 'string' ? { city } : {}),
    }),
  );
}
export async function walkQueue(
  points: RoutePlace[],
  client: WalkingClient,
  signal?: AbortSignal,
): Promise<WalkingRoute | undefined> {
  if (signal?.aborted) throw new Error('Queue walk cancelled.');
  if (points.length < 2) return undefined;
  const city = cityForRoutePlace(points[0]);
  if (!city || points.some((point) => cityForRoutePlace(point)?.id !== city.id))
    throw new Error(
      'Your queue contains bars in different cities. Keep a walking route in one city by removing the other cities’ bars.',
    );
  // Chunk long queues within the router's waypoint limit, retaining every visit.
  const coordinates: WalkingRoute['coordinates'] = [];
  let distance = 0,
    duration = 0;
  for (let start = 0; start < points.length - 1; start += 24) {
    const part = await client.walk(points.slice(start, start + 25), signal);
    if (signal?.aborted) throw new Error('Queue walk cancelled.');
    coordinates.push(...(coordinates.length ? part.coordinates.slice(1) : part.coordinates));
    distance += part.distance;
    duration += part.duration;
  }
  return { coordinates, distance, duration };
}

export function queueMarkers(visits: QueueVisit[]) {
  const markers = new Map<string, { latitude: number; longitude: number; visits: QueueVisit[] }>();
  for (const visit of visits) {
    if (visit.latitude === null || visit.longitude === null) continue;
    const key = visit.latitude + ',' + visit.longitude;
    const marker = markers.get(key);
    if (marker) marker.visits.push(visit);
    else
      markers.set(key, { latitude: visit.latitude, longitude: visit.longitude, visits: [visit] });
  }
  return [...markers.values()];
}
