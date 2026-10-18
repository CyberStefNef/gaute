import { canonicalBeerCatalogue } from './beers';
import oslo from '../data/oslo.json';
import gothenburg from '../data/gothenburg.json';
import copenhagen from '../data/copenhagen.json';
import retiredVenueIds from '../data/retired-venue-ids.json';
import type { Catalogue, Venue } from './domain';
import { cityForVenue } from './cities';
import { withNewerVenueLocation } from './venue-location';

export const expansionVenues = [...gothenburg, ...copenhagen] as unknown as Venue[];
const researchedVenues = [...(oslo as unknown as Catalogue).venues, ...expansionVenues];
const retiredIds = new Set(retiredVenueIds);
// A cached catalogue or an older API must not erase independently researched venues.
// Prefer a published venue at the same observation date; an older API/cache
// must not overwrite a newer independently reviewed menu bundled with the app.
function priceObservation(venue: Venue): number {
  return Math.max(
    -Infinity,
    ...[venue.menuCheckedAt, ...venue.offers.map((offer) => offer.checkedAt)]
      .map((value) => Date.parse(value || ''))
      .filter(Number.isFinite),
  );
}
export function withExpansion(catalogue: Catalogue): Catalogue {
  const venues = new Map(researchedVenues.map((venue) => [venue.id, venue]));
  for (const venue of catalogue.venues) {
    if (retiredIds.has(venue.id)) continue;
    const fallback = venues.get(venue.id);
    const preferred =
      !fallback || priceObservation(venue) >= priceObservation(fallback) ? venue : fallback;
    // Searchable public names survive older caches and menu-only API updates.
    const aliases = [
      ...new Set([
        ...(fallback?.aliases || []),
        ...(venue.aliases || []),
        ...(fallback && fallback.name !== venue.name ? [fallback.name, venue.name] : []),
      ]),
    ].filter((name) => name !== preferred.name);
    const located = withNewerVenueLocation(withNewerVenueLocation(preferred, fallback), venue);
    venues.set(venue.id, { ...located, ...(aliases.length ? { aliases } : {}) });
  }
  return canonicalBeerCatalogue({
    ...catalogue,
    venues: [...venues.values()].map((venue) => {
      const city = cityForVenue(venue);
      return {
        ...venue,
        city: city.id,
        offers: venue.offers.map((offer) => ({ ...offer, currency: city.currency })),
      };
    }),
  });
}
export const bundledCatalogue = withExpansion(oslo as unknown as Catalogue);
