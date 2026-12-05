import { distanceKm, type Venue } from './domain';
import type { Position } from './location-accuracy';

export const CHECK_IN_TTL = 10 * 60_000;
export const CHECK_IN_RADIUS_METRES = 150;

/**
 * A fresh, precise position within 150 m of a placed venue, counting the fix's
 * accuracy. Shared by price proposals and venue reports. GPS is client-reported
 * and can be spoofed: this is a contribution gate, never proof.
 */
export function checkNearVenue(
  venue: { latitude?: number | null; longitude?: number | null },
  position: Position,
  now = Date.now(),
  tooFar = 'Move closer to the bar to propose a price.',
) {
  if (venue.latitude == null || venue.longitude == null)
    throw Error('This bar has no verified map location yet.');
  if (
    !position ||
    !Number.isFinite(position.latitude) ||
    Math.abs(position.latitude) > 90 ||
    !Number.isFinite(position.longitude) ||
    Math.abs(position.longitude) > 180 ||
    position.approximate === true ||
    position.accuracy == null ||
    !Number.isFinite(position.accuracy) ||
    position.accuracy < 0 ||
    position.accuracy > 75 ||
    position.timestamp == null ||
    !Number.isFinite(position.timestamp) ||
    now - position.timestamp > 60_000 ||
    position.timestamp > now + 1000
  )
    throw Error('Use a fresh, precise location to check in. Try again outdoors.');
  const metres =
    distanceKm(position, { latitude: venue.latitude, longitude: venue.longitude }) * 1000;
  if (metres + position.accuracy > CHECK_IN_RADIUS_METRES) throw Error(tooFar);
}

export function validatePriceCheckIn(venue: Venue, position: Position, now = Date.now()) {
  checkNearVenue(venue, position, now);
}

export const PRICE_PROPOSAL_CONDITIONS = [
  { value: '', label: 'Not specified' },
  { value: 'regular', label: 'Regular price' },
  { value: 'happy-hour', label: 'Happy hour' },
  { value: 'student', label: 'Student price' },
] as const;
export type PriceProposalCondition = (typeof PRICE_PROPOSAL_CONDITIONS)[number]['value'];

export type PriceProposalInput = {
  beerTypeId?: string;
  ml: number;
  price: number;
  condition?: PriceProposalCondition;
};
export function validatePriceProposal(
  input: unknown,
): PriceProposalInput & { condition: PriceProposalCondition } {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw Error('Enter a serving size (100–3000 ml) and a valid price.');
  const value = input as PriceProposalInput;
  if (
    (value.beerTypeId !== undefined &&
      (typeof value.beerTypeId !== 'string' ||
        !value.beerTypeId ||
        value.beerTypeId.length > 200)) ||
    !Number.isInteger(value.ml) ||
    value.ml < 100 ||
    value.ml > 3000 ||
    !Number.isFinite(value.price) ||
    value.price <= 0 ||
    value.price > 10_000 ||
    Math.abs(value.price * 100 - Math.round(value.price * 100)) > 0.00001
  )
    throw Error('Enter a serving size (100–3000 ml) and a valid price.');
  if (Object.hasOwn(value, 'beer')) throw Error('Choose a listed beer or skip the beer name.');
  if (
    value.condition !== undefined &&
    !PRICE_PROPOSAL_CONDITIONS.some((preset) => preset.value === value.condition)
  )
    throw Error('Choose a price condition from the available options.');
  return {
    ...(value.beerTypeId ? { beerTypeId: value.beerTypeId } : {}),
    ml: value.ml,
    price: value.price,
    condition: value.condition ?? '',
  };
}
