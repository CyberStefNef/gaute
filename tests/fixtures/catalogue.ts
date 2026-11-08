import { canonicalBeerCatalogue } from '../helpers/canonical-catalogue';
import { BOOTSTRAP_CITIES } from '../../src/lib/cities';
import type { Catalogue, Venue } from '../../src/lib/domain';

// Fabricated records only. No production names, IDs, observations or prices.
export const syntheticCatalogue: Catalogue = canonicalBeerCatalogue({
  fetchedAt: '2026-10-21T12:00:00Z',
  source: 'Synthetic development fixtures, not actual venues or prices',
  cities: Object.values(BOOTSTRAP_CITIES),
  venues: Object.values(BOOTSTRAP_CITIES).flatMap((city) =>
    Array.from({ length: 900 }, (_, index): Venue => ({
      id: `${city.id}-fixture-${index}`,
      city: city.id,
      name: `Example ${city.localName} pub ${index}`,
      address: `Synthetic street ${index}, ${city.localName}`,
      latitude: city.center.latitude + index * 0.00001,
      longitude: city.center.longitude + index * 0.00001,
      offers:
        index % 5 === 4
          ? []
          : [
              {
                id: `${city.id}-fixture-${index}-lager`,
                beer: 'Example Lager',
                price: 70 + (index % 25),
                ml: 500,
                currency: city.currency,
                checkedAt: '2026-10-21',
                condition: 'Regular price',
                sourceKind: 'menu',
                source: 'https://example.invalid/menu',
              },
            ],
    })),
  ),
});
