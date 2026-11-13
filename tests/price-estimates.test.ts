import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { clientCatalogue } from '../src/lib/client-catalogue';
import {
  authoritativeOffers,
  cheapest,
  eligible,
  type Offer,
  type PlannedBeer,
  type Venue,
} from '../src/lib/domain';
import { publicOffer, publicPlannedBeer, publicSavedPlan } from '../src/lib/public-prices';
import {
  priceLabel,
  priceAccessibilityLabel,
  validPriceEstimate,
} from '../src/lib/price-estimates';
import { searchVenues } from '../src/lib/venue-search';
import { corridorStops } from '../src/lib/routes';
import { restoreState } from '../src/lib/restore-state';
import { routeFixture } from './route-fixture';

const estimated: Offer = {
  id: 'estimated',
  beer: 'Beer (unspecified)',
  price: 120,
  ml: 500,
  currency: 'NOK',
  checkedAt: '2026-10-19',
  sourceKind: 'imported',
  condition: 'Estimated price and serving size; ordinary service',
  priceEstimate: {
    low: 100,
    high: 145,
    confidence: 'low',
    basis: 'Comparable public menus; actual venue amount unknown.',
    sources: ['https://example.org/menu'],
  },
};
const venue: Venue = {
  id: 'oslo-estimate',
  name: 'Estimate Bar',
  address: 'Oslo',
  latitude: 59.91,
  longitude: 10.75,
  offers: [estimated],
};
const response = (offers: Offer[]) => ({
  fetchedAt: '2026-10-19T12:00:00Z',
  source: 'Catalogue',
  venues: [{ ...venue, offers }],
});
const date = new Date('2026-10-19T18:00:00Z');

test('assumed 500 ml price models cannot pass the verified half-litre filter', () => {
  assert.equal(cheapest(venue, date, false, true), undefined);
  assert.equal(searchVenues([venue], { query: '', date, exact: true })[0]?.offer, undefined);
});

test('estimates remain explicit through catalogue, offline, saved-route and personal-plan projections', async () => {
  const misleading = {
    ...estimated,
    sourceKind: 'menu' as const,
    source: 'https://venue.example/menu',
    sourcePublishedAt: '2026-10-19',
    sourceObservedAt: '2026-10-19',
  };
  const published = publicOffer(misleading);
  assert.equal(published.sourceKind, 'imported');
  assert.equal(published.source, undefined);
  assert.equal(published.sourcePublishedAt, undefined);
  assert.equal(published.sourceObservedAt, undefined);
  assert.deepEqual(published.priceEstimate, estimated.priceEstimate);
  assert.notEqual(published.priceEstimate, estimated.priceEstimate);
  const downloaded = clientCatalogue(response([misleading]));
  assert.deepEqual(clientCatalogue(JSON.parse(JSON.stringify(downloaded))), downloaded);
  const item: PlannedBeer = {
    ...misleading,
    id: 'plan',
    venueId: venue.id,
    venue: venue.name,
    done: false,
    note: '',
    addedAt: '2026-10-19',
  };
  const projected = publicPlannedBeer(item);
  assert.deepEqual(projected.priceEstimate, estimated.priceEstimate);
  assert.equal(projected.source, undefined);
  assert.equal(projected.sourceKind, 'imported');
  const saved = publicSavedPlan(routeFixture([{ venue, offer: misleading }]));
  assert.deepEqual(saved.stops[0].offer.priceEstimate, estimated.priceEstimate);
  const restored = await restoreState(
    async <T>(key: string) => (key === 'plan' ? [projected] : null) as T,
  );
  assert.deepEqual(restored.plan?.[0].priceEstimate, estimated.priceEstimate);
});

test('invalid estimate metadata cannot silently become an unlabelled published price', async () => {
  for (const priceEstimate of [
    null,
    {},
    { ...estimated.priceEstimate, low: 0 },
    { ...estimated.priceEstimate, high: 110 },
    { ...estimated.priceEstimate, low: 150 },
    { ...estimated.priceEstimate, high: Infinity },
    { ...estimated.priceEstimate, basis: ' ' },
    { ...estimated.priceEstimate, confidence: 'high' },
    { ...estimated.priceEstimate, sources: [] },
    { ...estimated.priceEstimate, sources: ['javascript:alert(1)'] },
    { ...estimated.priceEstimate, sources: ['https://user:password@example.org/menu'] },
  ]) {
    const offer = { ...estimated, priceEstimate } as Offer;
    assert.equal(validPriceEstimate(priceEstimate, offer.price), false);
    assert.throws(() => publicOffer(offer), /Invalid price estimate/);
    assert.throws(() => clientCatalogue(response([offer])), /Invalid catalogue/);
    assert.equal(eligible(offer, date), false);
    const item = {
      ...offer,
      venueId: venue.id,
      venue: venue.name,
      done: false,
      note: '',
      addedAt: '2026-10-19',
    };
    const restored = await restoreState(
      async <T>(key: string) => (key === 'plan' ? [item] : null) as T,
    );
    assert.equal(restored.planReadable, false);
  }
  const sanitised = publicOffer({
    ...estimated,
    priceEstimate: {
      ...estimated.priceEstimate!,
      basis: '  Context  ',
      sources: ['https://example.org/menu', 'https://example.org/menu'],
      extra: 'not public',
    } as never,
  });
  assert.equal(sanitised.priceEstimate?.basis, 'Context');
  assert.deepEqual(sanitised.priceEstimate?.sources, ['https://example.org/menu']);
  assert.equal('extra' in sanitised.priceEstimate!, false);
});

test('inferred comparisons require ordinary-service opt-in and preserve every access restriction', () => {
  assert.equal(eligible(estimated, date), true);
  assert.equal(eligible(estimated, date, true), true);
  assert.equal(
    eligible({ ...estimated, priceEstimate: undefined }, date),
    false,
    'Legacy clients must not rank this new condition as an observed price',
  );
  for (const condition of [
    'Estimated price',
    'Regular price',
    'Estimated price; Monday 18–22',
    'Estimated price; ordinary service; student membership required',
    'Estimated price; ordinary service; ticket/admission required',
    'Estimated price; ordinary service; private booking only',
    'Estimated price; ordinary service; seasonal service',
    'Estimated price; ordinary service; access unconfirmed',
    'Estimated price; ordinary service; beer service unconfirmed',
  ])
    assert.equal(eligible({ ...estimated, condition }, date), false, condition);
  const timed = { ...estimated, condition: 'Estimated price; ordinary service; Monday 18–22' };
  assert.equal(eligible(timed, date), true);
  assert.equal(eligible(timed, new Date('2026-10-20T18:00:00Z')), false);
  assert.equal(eligible(timed, date, true), false);
});

test('observed prices replace estimates in both browse results and route candidates', () => {
  const historical: Offer = {
    ...estimated,
    id: 'historical',
    price: 80,
    priceEstimate: undefined,
    sourceKind: 'menu',
    source: 'https://venue.example/old-menu',
    condition: 'Historical menu; current price unverified',
  };
  const suppressedGuide: Offer = {
    ...historical,
    id: 'guide',
    price: 60,
    sourceKind: 'guide',
    condition: 'Regular',
  };
  const v = { ...venue, offers: [historical, suppressedGuide, estimated] };
  const walk = {
    coordinates: [
      [10.74, 59.91],
      [10.76, 59.91],
    ] as [number, number][],
    distance: 1000,
    duration: 800,
  };
  assert.deepEqual(
    authoritativeOffers(v).map((o) => o.id),
    ['historical', 'estimated'],
  );
  assert.equal(cheapest(v, date)?.id, 'estimated');
  assert.equal(searchVenues([v], { query: '', date })[0].offer?.id, 'estimated');
  assert.equal(corridorStops([v], walk, date, 10)[0].offer.id, 'estimated');
  const current: Offer = {
    ...historical,
    id: 'current',
    price: 160,
    ml: 400,
    condition: 'Regular',
  };
  const updated = { ...v, offers: [...v.offers, current] };
  assert.equal(cheapest(updated, date)?.id, 'current');
  assert.equal(searchVenues([updated], { query: '', date })[0].offer?.id, 'current');
  assert.equal(corridorStops([updated], walk, date, 10)[0].offer.id, 'current');
  assert.equal(
    cheapest(updated, date, false, true),
    undefined,
    'An exact-size filter must not revive an estimate over a current observed serving',
  );
  assert.equal(
    searchVenues([updated], { query: '', date, max: 150 })[0].offer,
    undefined,
    'A cheaper inference must not evade the observed menu price',
  );
});

test('formatted estimated amounts and accessibility copy remain distinct from observed prices', () => {
  assert.equal(priceLabel(estimated, '120 NOK'), '≈ 120 NOK');
  assert.equal(priceLabel({ ...estimated, priceEstimate: undefined }, '120 NOK'), '120 NOK');
  assert.equal(priceAccessibilityLabel(estimated, '≈ 120 NOK'), 'Estimated price, ≈ 120 NOK');
  assert.equal(
    priceAccessibilityLabel(estimated, '≈ 120 NOK', 'Anslått pris'),
    'Anslått pris, ≈ 120 NOK',
  );
});

test('estimate details render the range, warning and precise actual-serving quantity', () => {
  const code = transformSync(readFileSync('src/components/price-estimate-note.tsx', 'utf8'), {
    loader: 'tsx',
    format: 'cjs',
    jsx: 'transform',
  }).code;
  const module = { exports: {} as { PriceEstimateNote: (props: unknown) => unknown } };
  const react = {
    createElement: (type: unknown, props: unknown, ...children: unknown[]) => ({
      type,
      props,
      children,
    }),
  };
  const mocks: Record<string, unknown> = {
    'react-native': { View: 'View' },
    'expo-linking': { openURL: () => assert.fail('Rendering must not open external links') },
    './ui/text': { Text: 'Text' },
    './ui/button': { Button: 'Button' },
    '@/lib/currency-context': {
      useCurrency: () => ({ format: (amount: number) => amount + ' NOK' }),
    },
    '@/lib/language': {
      useTranslation: () => ({
        t: (value: string) => value,
        number: new Intl.NumberFormat('en', { maximumFractionDigits: 1 }).format,
      }),
    },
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
  for (const details of [false, true]) {
    const text = flatten(
      module.exports.PriceEstimateNote({
        offer: {
          ml: 568,
          volumeEstimate: {
            basis: 'Internal research narrative',
            confidence: 'low',
            sources: ['https://example.org/proof'],
            alternativesMl: [284],
          },
        },
        currency: 'GBP',
        details,
      }),
    );
    assert.equal(text, 'Estimated serving size · ≈ 568 ml');
    assert.ok(!text.includes('Internal research narrative'));
    assert.ok(!text.includes('confidence'));
    assert.ok(!text.includes('https://example.org/proof'));
  }
  for (const ml of [330, 320]) {
    const text = flatten(
      module.exports.PriceEstimateNote({
        offer: { ...estimated, ml },
        currency: 'NOK',
        details: true,
      }),
    );
    assert.ok(text.includes('Estimated price · ≈ 100 NOK–145 NOK'));
    assert.ok(text.includes(ml + ' ml'), text);
    assert.ok(text.includes('Not a verified venue price'));
    assert.ok(!text.includes(estimated.priceEstimate!.basis));
    assert.ok(!text.includes('0.3 L'));
  }
});
