import { distanceKm, type Venue } from './domain';
import { canonicalVenueId } from './venue-id';

type Placed = Venue & { latitude: number; longitude: number };
const placed = (venue: Venue): venue is Placed =>
  Number.isFinite(venue.latitude) && Number.isFinite(venue.longitude);

/** The catalogue IDs of places the person has been, from their own visit rows. */
export function visitedSet(venueIds: readonly string[]) {
  return new Set(venueIds.map((id) => canonicalVenueId(id)));
}

/**
 * How many of each city's bars the person has tried: a count, not a score.
 * Cities they have not been to are left out.
 */
export function exploredByCity(visited: ReadonlySet<string>, venues: readonly Venue[]) {
  const cities = new Map<string, { city: string; visited: number; total: number }>();
  for (const venue of venues) {
    if (!venue.city) continue;
    const row = cities.get(venue.city) ?? { city: venue.city, visited: 0, total: 0 };
    row.total++;
    if (visited.has(venue.id)) row.visited++;
    cities.set(venue.city, row);
  }
  return [...cities.values()]
    .filter((row) => row.visited > 0)
    .sort((a, b) => b.visited - a.visited || a.city.localeCompare(b.city));
}

/** The closest placed bar the person has not tried, within walking distance. */
export function nearestUntried(
  venues: readonly Venue[],
  visited: ReadonlySet<string>,
  from: { latitude: number; longitude: number },
  maxKm = 5,
) {
  let best: { venue: Placed; km: number } | null = null;
  for (const venue of venues) {
    if (visited.has(venue.id) || !placed(venue)) continue;
    const km = distanceKm(from, venue);
    if (km <= maxKm && (!best || km < best.km)) best = { venue, km };
  }
  return best;
}

/**
 * Untried bars as map rows, drawn under the person's own visits. Only cities
 * the person has explored, so the map stays on their streets.
 */
export function untriedRows(
  venues: readonly Venue[],
  visited: ReadonlySet<string>,
  cities: ReadonlySet<string>,
) {
  return venues
    .filter((venue) => !visited.has(venue.id) && venue.city && cities.has(venue.city))
    .map((venue) => ({ venueId: venue.id, venueName: venue.name, kind: 'untried' as const }));
}
