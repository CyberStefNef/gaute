import redirects from '../data/venue-id-redirects.json';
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
  venues: readonly {
    id: string;
    name: string;
    latitude?: number | null;
    longitude?: number | null;
  }[],
  mapping: Readonly<Record<string, string>> = redirects,
) {
  const current = new Map(venues.map((venue) => [venue.id, venue]));
  // Coordinates let the server check that a venue report comes from the bar.
  const rows: {
    key: string;
    name: string;
    canonicalKey?: string;
    latitude?: number;
    longitude?: number;
  }[] = venues.map((venue) => ({
    key: venue.id,
    name: venue.name,
    ...(Number.isFinite(venue.latitude) && Number.isFinite(venue.longitude)
      ? { latitude: venue.latitude!, longitude: venue.longitude! }
      : {}),
  }));
  for (const id of Object.keys(mapping)) {
    const target = canonicalVenueId(id, mapping),
      venue = current.get(target);
    if (current.has(id) || !venue)
      throw Error('A reviewed venue redirect must lead from a retired ID to a current venue.');
    rows.push({ key: id, name: venue.name, canonicalKey: target });
  }
  return rows;
}
