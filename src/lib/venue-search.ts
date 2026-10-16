import { authoritativeOffers, distanceKm, eligible, perHalf, type Offer, type Venue } from './domain';

export function searchText(value: string) {
  return value.toLocaleLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/ø/g, 'o').replace(/æ/g, 'ae').replace(/[’']/g, '').replace(/\s+/g, ' ').trim();
}

export function matchesSearch(value: string, query: string) {
  const text = searchText(value);
  return searchText(query).split(' ').every(word => text.includes(word));
}

export type VenueResult = { venue: Venue; offer?: Offer; distance?: number };
export function searchVenues(venues: Venue[], options: {
  query: string; date: Date; regular?: boolean; exact?: boolean; max?: number;
  position?: { latitude: number; longitude: number }; sort?: 'price' | 'nearby';
}): VenueResult[] {
  const { query, date, regular, exact, max = Infinity, position, sort } = options;
  return venues.flatMap(venue => {
    const named = matchesSearch(`${venue.name} ${venue.address}`, query);
    const offer = authoritativeOffers(venue)
      .filter(o => eligible(o, date, regular) && (!exact || o.ml === 500) && perHalf(o) <= max)
      .filter(o => named || matchesSearch(`${venue.name} ${venue.address} ${o.beer}`, query))
      .sort((a, b) => perHalf(a) - perHalf(b) || a.price - b.price)[0];
    // A named place still exists when it has no price matching the filters.
    if (!offer && !(searchText(query) && named)) return [];
    const distance = position && venue.latitude != null && venue.longitude != null
      ? distanceKm(position, { latitude: venue.latitude, longitude: venue.longitude }) : undefined;
    return [{ venue, offer, distance }];
  }).sort((a, b) => {
    if (sort === 'nearby') {
      const distance = (a.distance ?? Infinity) - (b.distance ?? Infinity);
      if (distance) return distance;
    }
    if (!!a.offer !== !!b.offer) return a.offer ? -1 : 1;
    return (a.offer && b.offer ? perHalf(a.offer) - perHalf(b.offer) : 0)
      || a.venue.name.localeCompare(b.venue.name);
  });
}
