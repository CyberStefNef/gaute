import { BOOTSTRAP_CITIES, cityForVenue, validateCities } from '../../src/lib/cities';
import { clientCatalogue } from '../../src/lib/client-catalogue';
import type { Catalogue } from '../../src/lib/domain';

// Resolve each packet against its own metadata. A request must never depend on
// whichever catalogue a previous request installed in the app's city registry.
export function hostedCatalogue(value: unknown): Catalogue {
  if (!value || typeof value !== 'object') throw Error('Invalid catalogue');
  const packet = value as Catalogue;
  const cities = validateCities(packet.cities);
  const registry = Object.fromEntries(cities.map((city) => [city.id, city]));
  if (!Array.isArray(packet.venues)) throw Error('Invalid catalogue');
  for (const venue of packet.venues) {
    if (!venue || typeof venue.id !== 'string') throw Error('Invalid catalogue venue');
    if (venue.city != null && !Object.hasOwn(registry, venue.city))
      throw Error('Unknown catalogue city: ' + venue.city);
    if (
      venue.city == null &&
      packet.cities != null &&
      !cities.some((city) => venue.id.startsWith(city.id + '-'))
    )
      throw Error('Catalogue venue requires a city: ' + venue.id);
  }
  const data = {
    ...packet,
    cities,
    venues: packet.venues.map((venue) => {
      const city = cityForVenue(venue, registry);
      return {
        ...venue,
        city: city.id,
        offers: venue.offers.map((offer) => ({
          ...offer,
          currency: offer.currency === undefined ? city.currency : offer.currency,
        })),
        ...(venue.unsizedPrices
          ? {
              unsizedPrices: venue.unsizedPrices.map((price) => ({
                ...price,
                currency: price.currency === undefined ? city.currency : price.currency,
              })),
            }
          : {}),
      };
    }),
  };
  // Reuse the same evidence/price validation that installed clients apply, but
  // retain complete reviewed records and every offer in the full server export.
  clientCatalogue(data);
  return data;
}

export const LEGACY_CITIES = ['oslo', 'gothenburg', 'copenhagen', 'alesund'].filter((id) =>
  Object.hasOwn(BOOTSTRAP_CITIES, id),
);
