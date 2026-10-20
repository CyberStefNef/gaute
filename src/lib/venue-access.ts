import type { Venue } from './domain';

export const VENUE_ACCESS_LABELS = {
  public: 'Open to the public',
  students: 'Students only',
  'members-and-guests': 'Members and guests',
  'private-booking': 'Private booking required',
  'event-admission': 'Event admission required',
  'customers-only': 'Customers or residents only',
  'not-a-venue': 'Not a fixed venue',
  unknown: 'Access not confirmed',
} as const;

export function validVenueAccess(value: unknown): boolean {
  if (value === undefined) return true;
  if (!value || typeof value !== 'object') return false;
  const access = value as Record<string, unknown>;
  return (
    typeof access.type === 'string' &&
    Object.hasOwn(VENUE_ACCESS_LABELS, access.type) &&
    typeof access.source === 'string' &&
    /^https?:\/\/\S+$/.test(access.source) &&
    typeof access.checkedAt === 'string' &&
    Number.isFinite(Date.parse(access.checkedAt)) &&
    typeof access.notes === 'string' &&
    !!access.notes.trim()
  );
}

export function restrictedVenue(venue: Venue): boolean {
  return !!venue.access && !['public', 'unknown'].includes(venue.access.type);
}

export function visibleVenue(venue: Venue, showRestrictedVenues = false): boolean {
  return showRestrictedVenues || !restrictedVenue(venue);
}

export function venueVisibilityPreference(value: unknown): boolean {
  // Old installs and malformed values always keep restricted places hidden.
  return value === true;
}
