import redirects from '../data/venue-id-redirects.json';
import { findCityForVenue } from './cities';
// Explicit reviewed ID corrections only. Venue name aliases are search labels,
// never evidence that two IDs or people's historical visits are equivalent.
export function canonicalVenueId(
  id: string,
  mapping: Readonly<Record<string, string>> = redirects,
): string {
  const seen = new Set<string>();
  while (Object.hasOwn(mapping, id)) {
    if (seen.has(id) || seen.size >= 16 || typeof mapping[id] !== 'string' || !mapping[id])
      throw Error('Venue ID corrections need catalogue review.');
    seen.add(id);
    id = mapping[id];
  }
  return id;
}
/** @public Used by the standalone catalogue publisher. */
export function venueIndexWithRedirects(
  venues: readonly { id: string; name: string; city?: string }[],
  mapping: Readonly<Record<string, string>> = redirects,
) {
  const current = new Map(venues.map((venue) => [venue.id, venue]));
  // The city lets the server recognise a person's first evening in a city.
  const cityOf = (venue: { id: string; city?: string }) =>
    venue.city ?? findCityForVenue(venue)?.id;
  const rows: { key: string; name: string; canonicalKey?: string; city?: string }[] = venues.map(
    (venue) => {
      const city = cityOf(venue);
      return { key: venue.id, name: venue.name, ...(city ? { city } : {}) };
    },
  );
  for (const id of Object.keys(mapping)) {
    const target = canonicalVenueId(id, mapping),
      venue = current.get(target);
    if (current.has(id) || !venue)
      throw Error('A reviewed venue redirect must lead from a retired ID to a current venue.');
    const city = cityOf(venue);
    rows.push({ key: id, name: venue.name, canonicalKey: target, ...(city ? { city } : {}) });
  }
  return rows;
}
