import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cheapest, eligible, type Venue } from '../src/lib/domain';
import { publicOffer } from '../src/lib/public-prices';
import { searchVenues } from '../src/lib/venue-search';
import { priceAvailabilityLabel } from '../src/lib/price-display';
import { corridorStops } from '../src/lib/routes';

const data = new Map<string, Venue[]>();
function venue(city: string, id: string) {
  if (!data.has(city)) data.set(city, JSON.parse(readFileSync(`src/data/${city}.json`, 'utf8')));
  const found = data.get(city)!.find((venue) => venue.id === id);
  assert.ok(found, id);
  return found;
}
const date = new Date('2026-10-30T18:00:00+01:00');
for (const [city, id, count] of [
  ['copenhagen', 'copenhagen-licence-11920', 15],
  ['copenhagen', 'copenhagen-licence-11970', 4],
  ['copenhagen', 'copenhagen-licence-12117', 5],
  ['copenhagen', 'copenhagen-licence-13990', 2],
  ['copenhagen', 'copenhagen-licence-13931', 17],
  ['copenhagen', 'copenhagen-licence-14161', 7],
  ['copenhagen', 'copenhagen-licence-14176', 10],
  ['copenhagen', 'copenhagen-licence-12397', 21],
  ['copenhagen', 'copenhagen-licence-11880', 4],
  ['copenhagen', 'copenhagen-licence-12261', 1],
  ['copenhagen', 'copenhagen-licence-12449', 15],
  ['copenhagen', 'copenhagen-licence-12516', 10],
  ['copenhagen', 'copenhagen-licence-12548', 4],
  ['copenhagen', 'copenhagen-licence-12736', 13],
  ['copenhagen', 'copenhagen-discovery-bar-godt', 24],
  ['gothenburg', 'gothenburg-permit-34800077', 6],
  ['gothenburg', 'gothenburg-permit-34802910', 34],
  ['gothenburg', 'gothenburg-permit-34805009', 38],
] as const) {
  test(`${id} research notes cannot suppress its ordinary published prices`, () => {
    const pub = venue(city, id);
    const projected = { ...pub, offers: pub.offers.map(publicOffer) };
    for (const offers of [pub.offers, projected.offers]) {
      assert.equal(offers.filter((offer) => eligible(offer, date, true)).length, count);
      for (const offer of offers.filter((offer) => eligible(offer, date, true)))
        assert.equal(priceAvailabilityLabel(offer, date), undefined);
    }
    assert.ok(cheapest(projected, date, true));
    assert.ok(searchVenues([projected], { query: '', date, regular: true })[0]?.offer);
    assert.ok(
      pub.reviewNotes?.includes('Applicability normalization:'),
      'Verbatim research survives normalization',
    );
  });
}

test('ordinary and membership LA BAR tariffs retain distinct applicability and amounts', () => {
  const pub = venue('copenhagen', 'copenhagen-licence-12351');
  const ordinary = pub.offers.filter((offer) => offer.condition === 'Regular operator menu price');
  const members = pub.offers.filter((offer) => offer.condition.startsWith('NightPay+'));
  assert.deepEqual(
    ordinary.map((offer) => offer.price),
    [55, 55, 60],
  );
  assert.deepEqual(
    members.map((offer) => offer.price),
    [20, 20, 30],
  );
  for (const local of ['2026-10-30T21:30:00+01:00', '2026-10-30T23:30:00+01:00']) {
    const at = new Date(local);
    for (const offer of [...ordinary, ...ordinary.map(publicOffer)])
      assert.equal(eligible(offer, at), true);
    for (const offer of [...members, ...members.map(publicOffer)])
      assert.equal(eligible(offer, at), false);
  }
  for (const [local, price] of [
    ['2026-10-29T21:59:59+01:00', 30],
    ['2026-10-29T22:00:00+01:00', 55],
    ['2026-10-30T23:30:00+01:00', 55],
    ['2026-11-01T23:30:00+01:00', 30],
  ] as const)
    assert.equal(cheapest(pub, new Date(local))?.price, price, local);
});

test('Andys ordinary late tariff does not inherit the separate membership discount', () => {
  const pub = venue('copenhagen', 'copenhagen-licence-12412');
  for (const offer of [...pub.offers, ...pub.offers.map(publicOffer)]) {
    assert.equal(offer.price, 45);
    assert.equal(eligible(offer, new Date('2026-10-30T22:59:59+01:00')), false);
    assert.equal(eligible(offer, new Date('2026-10-30T23:00:00+01:00')), true);
  }
  assert.ok(pub.reviewNotes?.includes('NightPay footer'));
});

for (const [city, id, selection] of [
  ['copenhagen', 'copenhagen-licence-13855', 'unresolved'],
  ['gothenburg', 'gothenburg-permit-34800020', 'all'],
] as const) {
  test(`${id} unresolved applicability stays out of search and route candidates`, () => {
    const pub = venue(city, id);
    const offers = pub.offers.filter(
      (offer) => selection === 'all' || offer.condition.includes('applicability unresolved'),
    );
    assert.ok(offers.length);
    const projected = { ...pub, offers: offers.map(publicOffer) };
    const latitude = pub.latitude,
      longitude = pub.longitude;
    assert.ok(latitude !== null && longitude !== null);
    const walk = {
      distance: 200,
      duration: 200,
      coordinates: [
        [longitude - 0.001, latitude],
        [longitude + 0.001, latitude],
      ] as [number, number][],
    };
    for (const local of [
      '2026-10-30T19:30:00+01:00',
      '2026-10-31T14:00:00+01:00',
      '2026-10-31T23:30:00+01:00',
    ]) {
      const at = new Date(local);
      for (const offer of [...offers, ...projected.offers]) {
        assert.equal(eligible(offer, at), false);
        assert.equal(eligible(offer, at, true), false);
        assert.equal(priceAvailabilityLabel(offer, at), 'Check access and availability');
      }
      assert.equal(cheapest(projected, at), undefined);
      assert.equal(searchVenues([projected], { query: '', date: at })[0]?.offer, undefined);
      assert.deepEqual(corridorStops([projected], walk, at, 300, false, 0, city), []);
    }
  });
}

test('conflicting Mo Joe pitcher observations remain qualified while other ordinary prices recover', () => {
  const pub = venue('copenhagen', 'copenhagen-licence-12397');
  const pitcher = pub.offers.find(
    (offer) => offer.beer === 'Kronenbourg Blanc' && offer.ml === 1600,
  )!;
  assert.ok(pitcher);
  assert.equal(pitcher.price, 225);
  assert.equal(eligible(pitcher, date), false);
  assert.equal(eligible(publicOffer(pitcher), date), false);
  assert.ok(pub.reviewNotes?.includes('separate English-menu Kronenbourg 160cl amount conflicts'));
  assert.equal(
    eligible(
      pub.offers.find((offer) => offer.beer === 'Carlsberg' && offer.ml === 400)!,
      date,
    ),
    true,
  );
});
test('Runddelen’s unresolved special-event applicability is preserved alongside its clock restrictions', () => {
  const pub = venue('copenhagen', 'copenhagen-licence-13194');
  const offers = pub.offers.filter((offer) =>
    offer.condition.includes('special-event applicability unconfirmed'),
  );
  assert.equal(offers.length, 4);
  for (const at of [new Date('2026-10-30T20:00:00+01:00'), new Date('2026-10-30T23:00:00+01:00')])
    for (const offer of [...offers, ...offers.map(publicOffer)]) {
      assert.equal(eligible(offer, at), false);
      assert.equal(priceAvailabilityLabel(offer, at), 'Check access and availability');
    }
  assert.ok(pub.reviewNotes?.includes('special-event prices may differ'));
});
test('tap-selection research numbers cannot become opening hours', () => {
  const pub = venue('malmo', 'malmo-permit-12808510');
  const ids = [
    'se-menu-e2c7e9fcb6d3',
    'se-menu-814504f9533b',
    'se-menu-d0c46132dcc8',
    'se-menu-4317a5e86647',
    'se-menu-f6fc81ac749f',
    'se-menu-41b38790e8eb',
    'se-menu-8e9cee3bebc6',
    'se-menu-580e80ca09c2',
    'se-menu-ad1d9644db32',
  ];
  const offers = pub.offers.filter((offer) => ids.includes(offer.id));
  assert.equal(offers.length, ids.length);
  for (const offer of offers) {
    assert.equal(offer.condition, 'Regular menu price; draught', offer.id);
    assert.ok(
      pub.reviewNotes?.includes(
        `${offer.id}: Regular menu price; draught, rotating 4 taps from 6 listedbeers`,
      ),
      `${offer.id} retains its verbatim research note`,
    );
  }
  for (const local of ['2026-10-30T01:00:00+01:00', '2026-10-30T17:00:00+01:00'])
    for (const offer of [...offers, ...offers.map(publicOffer)])
      assert.equal(eligible(offer, new Date(local)), true, offer.id);
});
test('KosKos keeps serving-size verification separate from its regular price applicability', () => {
  const catalogue = JSON.parse(readFileSync('src/data/oslo.json', 'utf8')) as { venues: Venue[] };
  const pub = catalogue.venues.find((entry) => entry.id === 'own-1938437070ec7c');
  assert.ok(pub);
  const offer = pub.offers.find((entry) => entry.id === 'own-menu-own-1938437070ec7c-1');
  assert.ok(offer);
  assert.equal(offer.ml, 500);
  assert.equal(offer.price, 129);
  assert.equal(offer.sourceKind, 'menu');
  assert.equal(offer.source, 'https://www.koskososlo.no/meny');
  assert.ok(
    pub.reviewNotes?.includes('explicit 0.5 litre alternative on same visually checked menu'),
  );
  for (const local of ['2026-10-30T01:00:00+01:00', '2026-10-30T17:00:00+01:00'])
    for (const price of [offer, publicOffer(offer)]) {
      assert.equal(eligible(price, new Date(local), true), true);
      assert.equal(
        cheapest({ ...pub, offers: pub.offers.map(publicOffer) }, new Date(local), true, true)?.id,
        offer.id,
      );
    }
});
test('Twins retains its published schedule without treating the street number as a clock', () => {
  const pub = venue('gothenburg', 'gothenburg-permit-34801710');
  const offer = pub.offers.find(
    (offer) => offer.id === 'gothenburg-permit-34801710-twins-operator-aw-pint-volume-estimate',
  )!;
  assert.ok(offer);
  for (const [local, expected] of [
    ['2026-10-30T15:59:00+01:00', false],
    ['2026-10-30T16:00:00+01:00', true],
    ['2026-10-30T17:59:00+01:00', true],
    ['2026-10-30T18:00:00+01:00', false],
    ['2026-10-31T17:00:00+01:00', false],
  ] as const)
    for (const price of [offer, publicOffer(offer)])
      assert.equal(eligible(price, new Date(local)), expected, local);
  assert.ok(pub.reviewNotes?.includes('at Twins, Arkivgatan 2'));
});
