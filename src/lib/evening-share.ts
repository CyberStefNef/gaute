import type { Venue } from './domain';
import { venueGoogleMapsUrl, venueIdentity } from './venue-maps';

/** Google Maps directions take an origin, a destination and up to eight waypoints. */
export const MAX_SHARED_STOPS = 10;

/**
 * A walking route through an evening's stops in Google Maps, which opens in the
 * app or browser on every platform. Places are named, never located from the
 * device. Returns null when no stop is in the catalogue.
 */
export function googleWalkingUrl(venues: readonly (Venue | undefined)[]): string | null {
  const stops = venues
    .filter((venue): venue is Venue => Boolean(venue))
    .filter((venue, index, all) => index === 0 || all[index - 1].id !== venue.id)
    .slice(0, MAX_SHARED_STOPS);
  if (!stops.length) return null;
  if (stops.length === 1) return venueGoogleMapsUrl(stops[0]);
  // https://developers.google.com/maps/documentation/urls/get-started#directions-action
  const url = new URL('https://www.google.com/maps/dir/');
  url.searchParams.set('api', '1');
  url.searchParams.set('travelmode', 'walking');
  url.searchParams.set('origin', venueIdentity(stops[0]));
  url.searchParams.set('destination', venueIdentity(stops[stops.length - 1]));
  if (stops.length > 2)
    url.searchParams.set('waypoints', stops.slice(1, -1).map(venueIdentity).join('|'));
  return url.toString();
}

/** A share-sheet message: one summary line and the numbered stops. */
export function eveningShareText(summary: string, stopNames: readonly string[]) {
  const shown = stopNames.slice(0, MAX_SHARED_STOPS);
  const lines = shown.map((name, index) => `${index + 1}. ${name.replace(/\s+/g, ' ').trim()}`);
  if (stopNames.length > shown.length) lines.push(`+${stopNames.length - shown.length}`);
  return [summary, ...lines].join('\n');
}
