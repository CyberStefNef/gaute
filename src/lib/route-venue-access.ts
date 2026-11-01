import type { Venue } from './domain';
import type { RoutePlan } from './routes';
import { restrictedVenue, visibleVenue } from './venue-access';

/** Saved snapshots remain stored; current access and closure evidence controls use. */
export function routeVenueAccess(plan: RoutePlan, venues: Venue[], showRestrictedVenues = false) {
  const current = new Map(venues.map((venue) => [venue.id, venue]));
  const stops = plan.stops.map((stop) => ({
    ...stop,
    venue: {
      ...stop.venue,
      access: current.get(stop.venue.id)?.access ?? stop.venue.access,
      availability: current.has(stop.venue.id)
        ? current.get(stop.venue.id)?.availability
        : stop.venue.availability,
    },
  }));
  return {
    restrictedStops: stops.some((stop) => restrictedVenue(stop.venue)),
    unavailableStops: stops.some(
      (stop) =>
        stop.venue.availability?.status === 'temporarily-closed' ||
        stop.venue.availability?.status === 'permanently-closed',
    ),
    plan: {
      ...plan,
      stops: stops.filter((stop) => visibleVenue(stop.venue, showRestrictedVenues)),
    },
  };
}
