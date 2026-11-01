import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cheapest, eligible, type Catalogue, type Offer, type Venue } from '../src/lib/domain';
import { clientCatalogue } from '../src/lib/client-catalogue';
import { publicOffer, publicPlannedBeer } from '../src/lib/public-prices';
import { comparisonPriceLabel, priceLabel } from '../src/lib/price-estimates';
import { unsizedPricesForDisplay } from '../src/lib/serving-evidence';
import { searchVenues } from '../src/lib/venue-search';
import { validOperation } from '../convex/queueState';
import { visibleMapPoints } from '../src/lib/map-points';

const date = new Date('2026-10-21T18:00:00Z');
const observed: Offer = {
  id: 'photo-beer',
  beer: 'Example lager',
  price: 75,
  ml: 500,
  currency: 'SEK',
  checkedAt: '2026-10-20T12:00:00Z',
  source: 'https://example.com/menu',
  sourceKind: 'menu',
  condition: 'Regular price; estimated serving volume',
  volumeEstimate: {
    basis: 'Venue photograph and glass specification support this size; 400 ml remains possible.',
    confidence: 'medium',
    sources: ['https://example.com/venue-photo', 'https://example.com/glass'],
    alternativesMl: [400],
  },
};
const venue: Venue = {
  id: 'photo-venue',
  name: 'Photo Venue',
  city: 'gothenburg',
  address: 'Göteborg',
  latitude: 57.7,
  longitude: 11.95,
  offers: [observed],
};
const catalogue = (v: Venue): Catalogue => ({
  fetchedAt: observed.checkedAt,
  source: 'Research',
  venues: [v],
});

test('photo-supported volumes keep literal prices and label only the normalized comparison as approximate', () => {
  const result = clientCatalogue(JSON.parse(JSON.stringify(catalogue(venue)))).venues[0].offers[0];
  assert.deepEqual(result.volumeEstimate, observed.volumeEstimate);
  assert.equal(result.price, 75);
  assert.equal(result.checkedAt, observed.checkedAt);
  assert.equal(priceLabel(result, '75 SEK'), '75 SEK');
  assert.equal(comparisonPriceLabel(result, '75 SEK'), '≈ 75 SEK');
  assert.equal(cheapest(venue, date)?.id, observed.id);
  assert.equal(
    cheapest(venue, date, false, true),
    undefined,
    'Estimated 500 ml is not a confirmed half-litre serving',
  );
  assert.equal(searchVenues([venue], { query: '', date, exact: true })[0]?.offer, undefined);
  const item = publicPlannedBeer({
    ...observed,
    venueId: venue.id,
    venue: venue.name,
    note: '',
    done: false,
    addedAt: observed.checkedAt,
    rank: 0,
  });
  assert.deepEqual(item.volumeEstimate, observed.volumeEstimate);
  assert.equal(validOperation({ type: 'add', id: 'add', itemId: item.id, item }), true);
});

test('unknown-size menu amounts remain stored and displayed without inheriting a guide serving', () => {
  const { ml: _, volumeEstimate: __, ...price } = observed;
  const input: Venue = {
    ...venue,
    offers: [
      {
        ...observed,
        volumeEstimate: undefined,
        sourceKind: 'guide',
        sourcePublishedAt: '2026-06-01',
      },
    ],
    unsizedPrices: [
      {
        ...price,
        source: observed.source!,
        condition: 'Regular menu price; serving volume not published',
      },
    ],
  };
  const restored = clientCatalogue(JSON.parse(JSON.stringify(catalogue(input)))).venues[0];
  assert.equal(restored.offers.length, 1, 'Older source observations remain in the database');
  assert.equal(unsizedPricesForDisplay(restored)[0].price, 75);
  assert.equal(cheapest(restored, date), undefined);
  assert.equal(searchVenues([restored], { query: '', date })[0]?.offer, undefined);
  assert.equal(visibleMapPoints([], [restored], 18, [11, 57, 13, 59]).length, 1);
  const resolved = { ...restored, offers: [observed] };
  assert.deepEqual(unsizedPricesForDisplay(resolved), []);
  assert.equal(resolved.unsizedPrices?.length, 1, 'Source evidence remains stored');
});

test('malformed size evidence is rejected in catalogues, shared items and publication', () => {
  for (const volumeEstimate of [
    null,
    {},
    { ...observed.volumeEstimate, sources: [] },
    { ...observed.volumeEstimate, confidence: 'verified' },
    { ...observed.volumeEstimate, alternativesMl: [-500] },
    { ...observed.volumeEstimate, sources: ['https://user:password@example.com/photo'] },
  ]) {
    const offer = { ...observed, volumeEstimate } as unknown as Offer;
    assert.throws(
      () => clientCatalogue(catalogue({ ...venue, offers: [offer] })),
      /Invalid catalogue/,
    );
    assert.throws(() => publicOffer(offer), /Invalid serving estimate/);
    const item = {
      ...offer,
      venueId: venue.id,
      venue: venue.name,
      rank: 0,
      note: '',
      done: false,
      addedAt: observed.checkedAt,
    };
    assert.equal(validOperation({ type: 'add', id: 'add', itemId: item.id, item }), false);
  }
});

test('historical regular tariffs cannot become current comparisons through regular wording', () => {
  for (const condition of [
    'Historical guide price (2025); regular tariff reported; current price unconfirmed',
    'Regular price; historical menu',
    'Regular tariff; current price unconfirmed',
  ]) {
    const offer = { ...observed, volumeEstimate: undefined, condition };
    assert.equal(eligible(offer, date), false);
    assert.equal(cheapest({ ...venue, offers: [offer] }, date), undefined);
  }
});

test('literal undated guide prices retain evidence without becoming current comparisons', () => {
  const guide: Offer = {
    ...observed,
    volumeEstimate: undefined,
    sourceKind: 'guide',
    sourceDateUnknown: true,
    condition: 'Undated guide listing; source date unknown; current price unconfirmed',
  };
  const restored = clientCatalogue(catalogue({ ...venue, offers: [guide] })).venues[0];
  assert.equal(restored.offers[0].price, 75);
  assert.equal(restored.offers[0].sourceDateUnknown, true);
  assert.equal(restored.offers[0].source, guide.source);
  assert.equal(restored.offers[0].sourcePublishedAt, undefined);
  assert.equal(restored.offers[0].sourceObservedAt, undefined);
  assert.equal(cheapest(restored, date), undefined);
  assert.equal(eligible({ ...guide, condition: 'Regular price' }, date), false);
  const item = publicPlannedBeer({
    ...guide,
    venueId: venue.id,
    venue: venue.name,
    note: '',
    done: false,
    addedAt: observed.checkedAt,
    rank: 0,
  });
  assert.equal(item.sourceDateUnknown, true);
  assert.equal(item.sourceKind, 'guide');
  assert.equal(item.source, guide.source);
  assert.equal(validOperation({ type: 'add', id: 'add', itemId: item.id, item }), true);
  for (const invalid of [
    { ...guide, sourceDateUnknown: false },
    { ...guide, sourcePublishedAt: '2026-10-20' },
    { ...guide, sourceKind: 'imported' },
    { ...guide, condition: 'Regular price' },
  ]) {
    assert.throws(() => publicOffer(invalid as Offer), /Invalid undated price evidence/);
    assert.throws(
      () => clientCatalogue(catalogue({ ...venue, offers: [invalid as Offer] })),
      /Invalid catalogue/,
    );
    assert.equal(
      validOperation({ type: 'add', id: 'add', itemId: item.id, item: { ...item, ...invalid } }),
      false,
    );
  }
});
