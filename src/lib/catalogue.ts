import { canonicalBeerCatalogue } from './beers';
import oslo from '../data/oslo.json';
import gothenburg from '../data/gothenburg.json';
import copenhagen from '../data/copenhagen.json';
import alesund from '../data/alesund.json';
import lund from '../data/lund.json';
import malmo from '../data/malmo.json';
import type { Catalogue, Venue } from './domain';
import { cityForVenue } from './cities';

export const expansionVenues = [
  ...gothenburg,
  ...copenhagen,
  ...alesund,
  ...lund,
  ...malmo,
] as unknown as Venue[];
const catalogue = oslo as unknown as Catalogue;

// Assemble the current reviewed sources directly. Downloads replace client
// caches as a whole; no old API/cache overlay participates in publication.
export const bundledCatalogue = canonicalBeerCatalogue({
  ...catalogue,
  venues: [...catalogue.venues, ...expansionVenues].map((venue) => {
    const city = cityForVenue(venue);
    return {
      ...venue,
      city: city.id,
      offers: venue.offers.map((offer) => ({ ...offer, currency: city.currency })),
    };
  }),
});
