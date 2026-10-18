import type { Venue } from './domain';

const locationFields = [
  'latitude',
  'longitude',
  'address',
  'discoveryUrl',
  'locationSource',
  'locationCheckedAt',
  'locationPrecision',
  'locationNotes',
] as const;
const googleFields = [
  'googleMapsUrl',
  'googlePlaceId',
  'googleMapsCheckedAt',
  'googleMapsSource',
  'googleMapsKind',
  'googleMapsNotes',
] as const;
const observed = (value?: string) =>
  Number.isFinite(Date.parse(value || '')) ? Date.parse(value!) : -Infinity;

// Menu, location, listing, availability, beer service and hours have independent dates.
// A newer menu must preserve corrected location/hours facts and confirmed closure;
// only a newer availability observation can supersede that closure.
export function withNewerVenueLocation(venue: Venue, reference?: Venue): Venue {
  if (!reference || venue.id !== reference.id) return venue;
  const fields = [
    ...(observed(reference.locationCheckedAt) > observed(venue.locationCheckedAt)
      ? locationFields
      : []),
    ...(observed(reference.googleMapsCheckedAt) > observed(venue.googleMapsCheckedAt)
      ? googleFields
      : []),
  ];
  const newerAvailability =
    observed(reference.availability?.checkedAt) > observed(venue.availability?.checkedAt);
  const newerOpeningHours =
    observed(reference.openingHours?.checkedAt) > observed(venue.openingHours?.checkedAt);
  const newerBeerService =
    observed(reference.beerService?.checkedAt) > observed(venue.beerService?.checkedAt);
  if (!fields.length && !newerAvailability && !newerOpeningHours && !newerBeerService) return venue;
  const result = { ...venue };
  for (const field of fields) Object.assign(result, { [field]: reference[field] });
  if (newerAvailability) result.availability = reference.availability;
  if (newerOpeningHours) result.openingHours = reference.openingHours;
  if (newerBeerService) result.beerService = reference.beerService;
  return result;
}
