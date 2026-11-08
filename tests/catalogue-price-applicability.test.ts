import test from 'node:test';
import assert from 'node:assert/strict';
import { syntheticCatalogue } from './fixtures/catalogue';
import { cheapest, eligible, type Venue } from '../src/lib/domain';
import { publicOffer } from '../src/lib/public-prices';
import { priceAvailabilityLabel } from '../src/lib/price-display';
import { searchVenues } from '../src/lib/venue-search';
import { offerBeerId } from '../src/lib/beers';

// Fabricated scenarios preserve the former behavioural regression boundaries,
// without binding application tests to production venue IDs or tariffs.
function venue(city: string, id: string): Venue {
  const base = structuredClone(
    syntheticCatalogue.venues.find((v) => v.city === city && v.offers.length)!,
  );
  const conditions: Record<string, string[]> = {
    'example-tuesday': ['Regular price; Tuesday 13:00-20:15'],
    'example-wed-sun': ['Regular price; Wednesday-Sunday all day'],
    'example-split-start': ['Monday-Friday 14-23', 'Saturday-Sunday 11-23'],
    'example-holiday': ['Regular price; excluding holidays'],
    'example-events': ['Regular price; except event days'],
    'example-split-week': ['Monday-Thursday 16-18 and Friday 15-18'],
    'example-takeaway': ['Takeaway50cl can preorder, Friday-Saturday 12-16'],
  };
  base.id = id;
  base.name = 'Fabricated schedule example';
  base.offers = (conditions[id] ?? ['Regular price']).map((condition, index) => ({
    ...base.offers[0],
    id: id + (id === 'example-split-start' ? (index ? '-weekend' : '-weekday') : '-offer'),
    price: id === 'example-tuesday' ? 75 : id === 'example-wed-sun' ? 72 : 99,
    ml: 500,
    sourcePublishedAt: '2026-10-17',
    condition,
  }));
  if (id === 'example-split-start')
    base.offers.push(...base.offers.map((o) => ({ ...o, id: o.id.replace('example-', 'other-') })));
  return base;
}

test('A fabricated photographed regular price stays comparable after public normalization', () => {
  const pub = venue('gothenburg', 'example-photo');
  const price = pub.offers[0];
  assert.equal(price.sourcePublishedAt, '2026-10-17');
  assert.equal(price.price, 99);
  assert.equal(price.ml, 500);
  const projected = { ...pub, offers: pub.offers.map(publicOffer) };
  for (const date of [
    new Date('2026-10-30T18:00:00+01:00'),
    new Date('2026-11-01T18:00:00+01:00'),
  ]) {
    assert.equal(eligible(price, date), true);
    assert.equal(eligible(price, date, true), true);
    assert.equal(eligible(projected.offers[0], date), true);
    assert.equal(cheapest(projected, date)?.id, price.id);
    assert.equal(priceAvailabilityLabel(projected.offers[0], date), undefined);
    assert.equal(
      searchVenues([projected], { query: '', date, beerId: offerBeerId(price) })[0]?.offer?.id,
      price.id,
    );
  }
});

for (const [id, expectedPrice, windows] of [
  [
    'example-tuesday',
    75,
    [
      ['2026-10-26T18:00:00+01:00', false],
      ['2026-10-27T12:59:59+01:00', false],
      ['2026-10-27T13:00:00+01:00', true],
      ['2026-10-27T20:14:59+01:00', true],
      ['2026-10-27T20:15:00+01:00', false],
      ['2026-10-28T18:00:00+01:00', false],
    ],
  ],
  [
    'example-wed-sun',
    72,
    [
      ['2026-10-26T18:00:00+01:00', false],
      ['2026-10-27T18:00:00+01:00', false],
      ['2026-10-28T18:00:00+01:00', true],
      ['2026-11-01T18:00:00+01:00', true],
      ['2026-11-02T18:00:00+01:00', false],
    ],
  ],
] as const) {
  test(`${id} regular menu prices respect their explicit local schedule`, () => {
    const pub = venue('gothenburg', id);
    const projected = { ...pub, offers: pub.offers.map(publicOffer) };
    for (const [local, available] of windows) {
      const date = new Date(local);
      for (const regularOnly of [false, true]) {
        for (const price of [...pub.offers, ...projected.offers])
          assert.equal(eligible(price, date, regularOnly), available, `${local}: ${price.id}`);
        const best = cheapest(projected, date, regularOnly);
        assert.equal(!!best, available, local);
        if (best) assert.equal(best.price, expectedPrice);
        const results = searchVenues([projected], { query: '', date, regular: regularOnly });
        assert.equal(!!results[0]?.offer, available, local);
        const beerResults = searchVenues([projected], {
          query: '',
          date,
          regular: regularOnly,
          beerId: offerBeerId(pub.offers[0]),
        });
        assert.equal(!!beerResults[0]?.offer, available, local);
      }
    }
  });
}

test('regular operator menu prices keep evidence dates in research metadata, not applicability', () => {
  const date = new Date('2026-10-30T18:00:00+01:00');
  for (const [city, id, prefix] of [
    ['gothenburg', 'example-menu-a', 'example-menu-a-'],
    ['copenhagen', 'example-menu-b', 'example-menu-b-'],
    ['copenhagen', 'example-menu-c', 'example-menu-c-'],
  ]) {
    const pub = venue(city, id);
    const prices = pub.offers.filter((price) => price.id.startsWith(prefix));
    assert.ok(prices.length, id);
    for (const price of prices) {
      assert.equal(eligible(price, date), true, price.id);
      assert.equal(eligible(publicOffer(price), date), true, price.id);
    }
    assert.ok(cheapest({ ...pub, offers: pub.offers.map(publicOffer) }, date), id);
  }
});

test('A fabricated branch’s weekday and weekend starts use the independently published local times', () => {
  const pub = venue('malmo', 'example-split-start');
  const projected = { ...pub, offers: pub.offers.map(publicOffer) };
  for (const [local, available, weekend] of [
    ['2026-10-30T13:59:59+01:00', false, false],
    ['2026-10-30T14:00:00+01:00', true, false],
    ['2026-10-31T10:59:59+01:00', false, true],
    ['2026-10-31T11:00:00+01:00', true, true],
    ['2026-11-01T10:59:59+01:00', false, true],
    ['2026-11-01T11:00:00+01:00', true, true],
  ] as const) {
    const date = new Date(local);
    assert.equal(
      pub.offers.filter((price) => eligible(price, date)).length,
      available ? 2 : 0,
      local,
    );
    const best = cheapest(projected, date);
    assert.equal(!!best, available, local);
    if (best) {
      assert.equal(best.price, 99);
      assert.equal(best.id.endsWith('-weekend'), weekend, local);
      assert.equal(priceAvailabilityLabel(best, date), undefined);
    }
  }
});

for (const [city, id] of [
  ['lund', 'example-holiday'],
  ['malmo', 'example-events'],
]) {
  test(`${id} unresolved holiday and event exclusions never become automatic prices`, () => {
    const pub = venue(city, id);
    const projected = { ...pub, offers: pub.offers.map(publicOffer) };
    for (const local of ['2026-12-25T16:30:00+01:00', '2026-10-30T16:30:00+01:00']) {
      const date = new Date(local);
      for (const price of [...pub.offers, ...projected.offers]) {
        assert.equal(eligible(price, date), false, price.id);
        assert.equal(priceAvailabilityLabel(price, date), 'Check access and availability');
        assert.equal(eligible({ ...price, condition: price.condition.split(';')[0] }, date), true);
      }
      assert.equal(cheapest(projected, date), undefined);
      assert.equal(searchVenues([projected], { query: '', date })[0]?.offer, undefined);
      assert.equal(
        searchVenues([projected], { query: '', date, beerId: offerBeerId(pub.offers[0]) }).length,
        0,
      );
    }
  });
}

test('A fabricated menu’s separate Monday–Thursday and Friday windows remain paired with their days', () => {
  const pub = venue('gothenburg', 'example-split-week');
  const projected = { ...pub, offers: pub.offers.map(publicOffer) };
  for (const [local, available] of [
    ['2026-10-26T15:59:59+01:00', false],
    ['2026-10-26T16:00:00+01:00', true],
    ['2026-10-29T17:59:59+01:00', true],
    ['2026-10-29T18:00:00+01:00', false],
    ['2026-10-30T14:59:59+01:00', false],
    ['2026-10-30T15:00:00+01:00', true],
    ['2026-10-30T15:30:00+01:00', true],
    ['2026-10-30T17:59:59+01:00', true],
    ['2026-10-30T18:00:00+01:00', false],
    ['2026-10-31T16:30:00+01:00', false],
  ] as const) {
    const date = new Date(local);
    for (const price of [...pub.offers, ...projected.offers])
      assert.equal(eligible(price, date), available, `${local}: ${price.id}`);
    assert.equal(!!cheapest(projected, date), available, local);
    assert.equal(!!searchVenues([projected], { query: '', date })[0]?.offer, available, local);
  }
});

test('A fabricated menu’s timed takeaway preorder discount stays outside onsite price comparisons', () => {
  const pub = venue('copenhagen', 'example-takeaway');
  const offers = pub.offers.filter((offer) =>
    offer.condition.startsWith('Takeaway50cl can preorder'),
  );
  assert.ok(offers.length);
  const projected = { ...pub, offers: offers.map(publicOffer) };
  for (const local of ['2026-10-30T14:00:00+01:00', '2026-10-31T14:00:00+01:00']) {
    const date = new Date(local);
    for (const offer of [...offers, ...projected.offers]) {
      assert.equal(eligible(offer, date), false, offer.id);
      assert.equal(priceAvailabilityLabel(offer, date), 'Check access and availability');
    }
    assert.equal(cheapest(projected, date), undefined);
  }
});
