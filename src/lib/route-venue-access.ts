import type { Venue } from './domain';
import type { RoutePlan } from './routes';
import { restrictedVenue, visibleVenue } from './venue-access';

/** Saved snapshots remain stored; current access evidence controls their display. */
export function routeVenueAccess(plan: RoutePlan, venues: Venue[], showRestrictedVenues = false) {
  const current = new Map(venues.map((venue) => [venue.id, venue]));
  const stops = plan.stops.map((stop) => ({
    ...stop,
    venue: { ...stop.venue, access: current.get(stop.venue.id)?.access ?? stop.venue.access },
  }));
  return {
    restrictedStops: stops.some((stop) => restrictedVenue(stop.venue)),
    plan: {
      ...plan,
      stops: stops.filter((stop) => visibleVenue(stop.venue, showRestrictedVenues)),
    },
  };
}
