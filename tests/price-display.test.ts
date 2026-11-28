import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import * as domain from '../src/lib/domain';
import type { Offer, Venue } from '../src/lib/domain';
import * as cities from '../src/lib/cities';
import * as offerTerms from '../src/lib/offer-terms';
import * as estimates from '../src/lib/price-estimates';
import * as display from '../src/lib/price-display';
import { searchVenues } from '../src/lib/venue-search';
import {
  groupMapPoints,
  mapPointsForResults,
  mapPriceLabel,
  visibleMapPoints,
} from '../src/lib/map-points';
import { corridorStops } from '../src/lib/routes';

const date = new Date('2026-10-19T18:00:00Z');
const estimated: Offer = {
  id: 'estimate',
  beer: 'Beer (unspecified)',
  price: 65,
  ml: 400,
  currency: 'NOK',
  checkedAt: '2026-10-19',
  sourceKind: 'imported',
  condition:
    'Estimated price and serving size; student membership required; event admission may apply',
  priceEstimate: {
    low: 50,
    high: 100,
    confidence: 'low',
    basis: 'Comparable venue context; amount unknown',
    sources: ['https://example.org/menu'],
  },
};
const venue = (id: string, offers: Offer[]): Venue => ({
  id,
  name: id,
  address: 'Oslo',
  latitude: 59.91,
  longitude: 10.75,
  offers,
});
const walk = {
  coordinates: [
    [10.74, 59.91],
    [10.76, 59.91],
  ] as [number, number][],
  distance: 1000,
  duration: 800,
};

test('the map shows the latest dated historical observation separately from current comparisons', () => {
  const old: Offer = {
    ...estimated,
    id: 'old',
    priceEstimate: undefined,
    sourceKind: 'guide',
    condition: 'Historical visit; current price unconfirmed',
    sourcePublishedAt: '2022-03-04',
  };
  const newer: Offer = { ...old, id: 'newer', price: 90, sourcePublishedAt: '2025-08-09' };
  const unknown: Offer = {
    ...old,
    id: 'undated',
    sourcePublishedAt: undefined,
    sourceDateUnknown: true,
    condition: 'Undated guide report; current price unconfirmed',
  };
  const historical = venue('past', [unknown, old, newer]);
  const current = venue('current', [
    { ...old, id: 'current', price: 100, condition: 'Regular price' },
  ]);
  const results = searchVenues([historical, current, venue('unknown', [unknown])], {
    query: '',
    date,
  });
  assert.equal(results.find((result) => result.venue.id === 'past')?.displayOffer, newer);
  const points = mapPointsForResults(results, date, 'historical');
  assert.equal(points.length, 2);
  assert.equal(points.find((point) => point.venue.id === 'past')?.comparisonEligible, false);
  assert.equal(visibleMapPoints(points, [], 14).length, 2);
  assert.equal(groupMapPoints(points, 14).length, 2);
  assert.equal(mapPriceLabel(newer, '90', false), '90');
  assert.equal(mapPriceLabel(newer, '90', true), '90');
  assert.equal(
    mapPriceLabel(
      {
        ...newer,
        volumeEstimate: {
          basis: 'Serving hypothesis',
          confidence: 'low',
          sources: ['https://example.org/menu'],
          alternativesMl: [284],
        },
      },
      '90',
      false,
    ),
    '≈ 90',
  );
  assert.equal(
    display.historicalPriceDate({
      ...newer,
      condition: 'Historical tariff under the former operator',
    }),
    undefined,
  );
  assert.equal(
    display.historicalPriceDate({ ...newer, condition: 'Historical menu; sold out' }),
    undefined,
  );
  assert.equal(mapPointsForResults(results, date, false).length, 1);
  assert.equal(domain.cheapest(historical, date), undefined);
  assert.equal(corridorStops([historical], walk, date, 20).length, 0);
  assert.equal(
    mapPointsForResults(
      searchVenues([historical], { query: '', date, beerId: 'heineken' }),
      date,
      'historical',
    ).length,
    0,
  );
  assert.equal(
    mapPointsForResults(searchVenues([historical], { query: '', date, max: 50 }), date, false)
      .length,
    0,
  );
  assert.equal(
    mapPointsForResults(
      searchVenues(
        [
          {
            ...historical,
            availability: {
              status: 'permanently-closed',
              checkedAt: '2026-10-19',
              source: 'https://example.org',
            },
          },
        ],
        { query: '', date },
      ),
      date,
      'historical',
    ).length,
    0,
  );
});

test('conditional prices remain in details while only sourced prices receive map bubbles', () => {
  const student = venue('oslo-student', [estimated]);
  const airport = venue('oslo-airport', [
    {
      ...estimated,
      id: 'published',
      price: 135,
      priceEstimate: undefined,
      sourceKind: 'menu',
      condition: 'Published airport menu; airside admission required',
    },
  ]);
  const results = searchVenues([student, airport], { query: '', date });
  assert.ok(results.every((result) => !result.offer && result.displayOffer));
  assert.equal(display.offerForDisplay(student, date)?.price, 65);
  assert.equal(display.offerForDisplay(airport, date)?.price, 135);
  const points = mapPointsForResults(results, date);
  assert.equal(points.length, 1);
  assert.equal(points[0].venue.id, airport.id);
  assert.ok(points.every((point) => point.comparisonEligible === false));
  assert.ok(groupMapPoints(points, 17).every((group) => group.count === 1));
  assert.equal(corridorStops([student, airport], walk, date, 20).length, 0);
  assert.equal(display.priceAvailabilityLabel(estimated, date), 'Check access and availability');
});

test('conditional rows never displace observed comparisons, cheapen rankings or bypass price filters', () => {
  const observed: Offer = {
    ...estimated,
    id: 'observed',
    price: 140,
    priceEstimate: undefined,
    sourceKind: 'menu',
    condition: 'Regular price',
  };
  const actual = venue('oslo-actual', [observed]);
  const conditional = venue('oslo-conditional', [
    {
      ...estimated,
      priceEstimate: undefined,
      sourceKind: 'menu',
      condition: 'Student membership required',
    },
  ]);
  const results = searchVenues([conditional, actual], { query: '', date });
  assert.equal(results[0].venue.id, actual.id);
  assert.equal(results[1].offer, undefined);
  const points = mapPointsForResults(results, date);
  const groups = groupMapPoints(points, 17);
  assert.equal(
    groups.length,
    2,
    'A cheaper conditional quote cannot become the observed price cluster representative',
  );
  assert.equal(
    groups.find((group) => group.point.comparisonEligible !== false)?.point.offer?.price,
    140,
  );
  assert.equal(
    mapPointsForResults(searchVenues([actual], { query: '', date, max: 100 }), date).length,
    0,
  );
  assert.equal(
    mapPointsForResults(searchVenues([conditional], { query: '', date, max: 100 }), date, false)
      .length,
    0,
  );
  assert.equal(searchVenues([conditional], { query: '', date, beerId: 'heineken' }).length, 0);
});

test('display selection avoids historical revival and cheaper membership quotes', () => {
  const historical: Offer = {
    ...estimated,
    id: 'historical',
    price: 40,
    priceEstimate: undefined,
    sourceKind: 'menu',
    condition: 'Historical menu; current price unverified',
  };
  assert.equal(
    display.offerForDisplay(venue('old', [historical, estimated]), date)?.id,
    'estimate',
  );
  const regular: Offer = {
    ...historical,
    id: 'regular',
    price: 129,
    sourceKind: 'guide',
    condition: 'Regular price; nightclub admission unverified',
  };
  const member: Offer = {
    ...regular,
    id: 'member',
    price: 49,
    condition: 'Student member price; nightclub admission required',
  };
  assert.equal(display.offerForDisplay(venue('club', [member, regular]), date)?.id, 'regular');
  assert.equal(display.priceAvailabilityLabel(historical, date), 'Price needs confirmation');
  assert.equal(
    display.priceAvailabilityLabel({ ...regular, condition: 'Monday before 18' }, date),
    'Not available now',
  );
  const closed = {
    ...venue('closed', [estimated]),
    availability: {
      status: 'permanently-closed' as const,
      checkedAt: '2026-10-19',
      source: 'https://example.org',
    },
  };
  assert.equal(display.offerForDisplay(closed, date), undefined);
  assert.equal(mapPointsForResults(searchVenues([closed], { query: '', date }), date).length, 0);
});

test('sold-out menu evidence cannot undercut an available beer or become a current comparison', () => {
  const available: Offer = {
    ...estimated,
    id: 'available',
    price: 69,
    priceEstimate: undefined,
    sourceKind: 'menu',
    condition: 'Regular price',
  };
  for (const condition of [
    'Regular menu price; out of stock when checked',
    'Regular price; sold out',
    'Regular price; slutsåld',
    'Monday after 16; out of stock',
  ]) {
    const unavailable = { ...available, id: 'unavailable', price: 39, condition };
    const mixed = venue('mixed-stock', [unavailable, available]);
    assert.equal(domain.cheapest(mixed, date)?.id, available.id);
    assert.equal(display.offerForDisplay(mixed, null)?.id, available.id);
    assert.equal(domain.eligible(unavailable, date), false);
    assert.equal(display.priceAvailabilityLabel(unavailable, date), 'Currently sold out');
  }
});

test('a list fallback renders the conditional actual-serving price and access explanation instead of No price', () => {
  const code = transformSync(readFileSync('src/components/unavailable-price.tsx', 'utf8'), {
    loader: 'tsx',
    format: 'cjs',
    jsx: 'transform',
  }).code;
  const module = { exports: {} as { UnavailablePrice: (props: unknown) => unknown } };
  const react = {
    createElement: (type: unknown, props: unknown, ...children: unknown[]) => ({
      type,
      props,
      children,
    }),
    useMemo: (read: () => unknown) => read(),
  };
  const mocks: Record<string, unknown> = {
    react,
    'react-native': { View: 'View' },
    './ui/text': { Text: 'Text' },
    './ui/button': { Button: 'Button' },
    './price-estimate-note': { PriceEstimateNote: 'EstimateNote' },
    './venue-access-note': { VenueAccessNote: 'VenueAccessNote' },
    './unsized-prices': { UnsizedPrices: 'UnsizedPrices' },
    '@/lib/serving-evidence': { unsizedPricesForDisplay: () => [] },
    '@/lib/domain': domain,
    '@/lib/cities': cities,
    '@/lib/offer-terms': offerTerms,
    '@/lib/price-estimates': estimates,
    '@/lib/price-display': display,
    '@/lib/currency-context': {
      useCurrency: () => ({ format: (amount: number) => amount + ' NOK' }),
    },
    '@/lib/language': { useTranslation: () => ({ t: (text: string) => text, number: String }) },
  };
  new Function('require', 'module', 'exports', 'React', code)(
    (id: string) => {
      assert.ok(id in mocks, id);
      return mocks[id];
    },
    module,
    module.exports,
    react,
  );
  const flatten = (node: any): string =>
    node == null
      ? ''
      : typeof node === 'object'
        ? (node.children || []).map(flatten).join('')
        : String(node);
  const text = flatten(
    module.exports.UnavailablePrice({ venue: venue('student', [estimated]), date }),
  );
  assert.match(text, /≈ 65 NOK \/ 400 ml/);
  assert.match(text, /Check access and availability/);
  assert.match(text, /Not included in price comparisons/);
  // The restriction is stated in the app's words; the research note stays hidden.
  assert.match(text, /Membership price/);
  assert.doesNotMatch(text, /event admission may apply/);
  assert.doesNotMatch(text, /No price|No eligible price|Not available now|Outside your filters/);
  const observed = {
    ...estimated,
    priceEstimate: undefined,
    sourceKind: 'menu' as const,
    condition: 'Regular price',
  };
  const filtered = flatten(
    module.exports.UnavailablePrice({ venue: venue('filtered', [observed]), date }),
  );
  assert.match(filtered, /Outside your filters/);
  assert.doesNotMatch(filtered, /Check access and availability|Not included in price comparisons/);
});
