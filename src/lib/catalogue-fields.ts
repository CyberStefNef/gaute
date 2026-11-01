import type { Venue } from './domain';

const VENUE_FIELDS = [
  'id',
  'city',
  'name',
  'address',
  'latitude',
  'longitude',
  'aliases',
  'offers',
  'unsizedPrices',
  'access',
  'availability',
] as const satisfies readonly (keyof Venue)[];

/** The catalogue is beers, prices and specials. Anything else never reaches a client. */
export function catalogueVenue(venue: Venue): Venue {
  return Object.fromEntries(
    VENUE_FIELDS.filter((field) => venue[field] !== undefined).map((field) => [
      field,
      venue[field],
    ]),
  ) as Venue;
}
