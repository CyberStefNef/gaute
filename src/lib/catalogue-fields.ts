import type { Venue } from './domain';

const VENUE_FIELDS = [
  'id',
  'city',
  'name',
  'address',
  'latitude',
  'longitude',
  'aliases',
  'googleMapsUrl',
  'googlePlaceId',
  'offers',
  'unsizedPrices',
  'access',
  'availability',
] as const satisfies readonly (keyof Venue)[];

/** Beers, prices, specials and what opens the venue. Anything else never reaches a client. */
export function catalogueVenue(venue: Venue): Venue {
  return Object.fromEntries(
    VENUE_FIELDS.filter((field) => venue[field] !== undefined).map((field) => [
      field,
      venue[field],
    ]),
  ) as Venue;
}
