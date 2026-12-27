import type { venueIndexWithRedirects } from '../../src/lib/venue-id';

type VenueRows = ReturnType<typeof venueIndexWithRedirects>;
export type VenueIndexChanges = { set: VenueRows; remove: string[] };
/** Only the rows that differ: rewriting the whole index costs database traffic. */
export function venueIndexChanges(before: VenueRows, after: VenueRows): VenueIndexChanges {
  const previous = new Map(before.map((row) => [row.key, JSON.stringify(row)]));
  const set = after.filter((row) => previous.get(row.key) !== JSON.stringify(row));
  for (const row of after) previous.delete(row.key);
  return { set, remove: [...previous.keys()] };
}
