import test from 'node:test';
import assert from 'node:assert/strict';
import { compareText } from '../src/lib/sort-text';
import { beerOptions } from '../src/lib/beers';
import { canonicalBeerCatalogue } from './helpers/canonical-catalogue';
import { searchVenues } from '../src/lib/venue-search';
import { groupMapPoints } from '../src/lib/map-points';
import type { Catalogue } from '../src/lib/domain';

test('catalogue, beer choices, venue results and map groups share one native collator', (t) => {
  const names = ['Ålesund', 'Aalborg', 'Öl', 'Øl', 'Göteborg', 'Zebra', 'ábaco', 'Bar'];
  const expected = [...names].sort((a, b) => a.localeCompare(b));
  const NativeCollator = Intl.Collator;
  let allocations = 0;
  Intl.Collator = class extends NativeCollator {
    constructor(...args: ConstructorParameters<typeof Intl.Collator>) {
      super(...args);
      allocations++;
    }
  } as typeof Intl.Collator;
  t.mock.method(String.prototype, 'localeCompare', () => {
    throw Error('Per-comparison native collators block Android catalogue startup');
  });
  try {
    assert.deepEqual([...names].sort(compareText), expected);
    const catalogue: Catalogue = {
      fetchedAt: '2026-10-21',
      source: 'Performance regression fixture',
      venues: Array.from({ length: 1200 }, (_, i) => ({
        id: 'oslo-sort-' + i,
        name: names[i % names.length] + ' ' + (1200 - i),
        address: 'Oslo',
        latitude: 59.91,
        longitude: 10.75,
        offers: [
          {
            id: 'offer-' + i,
            beer: 'Independent product ' + i,
            price: 90,
            ml: 500,
            condition: 'Regular',
            checkedAt: '2026-10-21',
            sourceKind: 'imported',
            currency: 'NOK',
          },
        ],
      })),
    };
    const normalized = canonicalBeerCatalogue(catalogue);
    const options = beerOptions(normalized.venues, normalized.beerTypes);
    const results = searchVenues(normalized.venues, {
      query: '',
      date: new Date('2026-10-21T20:00:00Z'),
    });
    const groups = groupMapPoints(
      results.map((result) => ({ venue: result.venue, offer: result.offer! })),
      12,
    );
    assert.equal(normalized.beerTypes?.length, 1200);
    assert.equal(options.length, 1200);
    assert.equal(results.length, 1200);
    assert.equal(
      groups.reduce((sum, group) => sum + group.count, 0),
      1200,
    );
    assert.equal(allocations, 1);
  } finally {
    Intl.Collator = NativeCollator;
  }
});
