import { test } from 'node:test';
import assert from 'node:assert/strict';
import { perHalf, eligible, cheapest, type Offer, type Venue } from '../src/lib/domain';
const o = (over: Partial<Offer> = {}): Offer => ({
  id: 'a',
  beer: 'Pils',
  price: 59,
  ml: 400,
  checkedAt: '2026-10-16',
  condition: 'Regular menu price',
  source: 'https://example.org/menu',
  sourceKind: 'guide',
  ...over,
});
test('compares equal volumes, not sticker prices', () => {
  assert.equal(perHalf(o()), 73.75);
  const v = { offers: [o(), o({ id: 'b', price: 69, ml: 500 })] } as Venue;
  assert.equal(cheapest(v, new Date())?.id, 'b');
  assert.equal(cheapest(v, new Date(), false, true)?.id, 'b');
});
test('offer stops at 21:00 Oslo time, including timezone conversion', () => {
  const x = o({ condition: 'Gyldig frem til kl 21' });
  assert.equal(eligible(x, new Date('2026-10-16T18:59:00Z')), true);
  assert.equal(eligible(x, new Date('2026-10-16T19:00:00Z')), false);
  assert.equal(eligible(x, new Date('2026-10-16T18:00:00Z'), true), false);
});
test('Tuesday prices are not valid Friday', () => {
  const x = o({ condition: 'Gyldig hele åpningstiden, tirsdag' });
  assert.equal(eligible(x, new Date('2026-10-13T18:00Z')), true);
  assert.equal(eligible(x, new Date('2026-10-16T18:00Z')), false);
});
test('unknown and restricted deals cannot become false cheapest prices', () => {
  for (const condition of ['Studentpris', 'Medlemspris', 'Condition unknown — check venue'])
    assert.equal(eligible(o({ condition }), new Date()), false);
  assert.equal(eligible(o({ price: 0 }), new Date()), false);
});
test('overnight time windows and winter timezone are respected', () => {
  const x = o({ condition: 'Gyldig kl 22–02' });
  assert.equal(eligible(x, new Date('2026-12-16T22:00Z')), true);
  assert.equal(eligible(x, new Date('2026-12-17T00:59Z')), true);
  assert.equal(eligible(x, new Date('2026-12-17T01:00Z')), false);
});
test('compound schedules preserve separate day groups, clock windows and explicit all-day exceptions', () => {
  for (const condition of [
    'Evening menu weekdays from 14:00 and weekends from 11:00',
    'Evening menu weekdays from 14:00; weekends from 11:00',
  ]) {
    const x = o({ condition });
    for (const [local, available] of [
      ['2026-10-30T13:59:00+01:00', false],
      ['2026-10-30T14:00:00+01:00', true],
      ['2026-10-31T10:59:00+01:00', false],
      ['2026-10-31T11:00:00+01:00', true],
      ['2026-11-01T10:59:00+01:00', false],
      ['2026-11-01T11:00:00+01:00', true],
    ] as const)
      assert.equal(eligible(x, new Date(local)), available, condition + local);
  }
  const split = o({ condition: 'Monday–Friday 12–14 and 17–19; Saturday all day' });
  assert.equal(eligible(split, new Date('2026-10-30T13:00:00+01:00')), true);
  assert.equal(eligible(split, new Date('2026-10-30T15:00:00+01:00')), false);
  assert.equal(eligible(split, new Date('2026-10-30T18:00:00+01:00')), true);
  assert.equal(eligible(split, new Date('2026-10-31T22:00:00+01:00')), true);
  assert.equal(eligible(split, new Date('2026-11-01T18:00:00+01:00')), false);
});
test('overnight weekday schedules belong to the day their service starts', () => {
  const x = o({ condition: 'Friday 22:00–02:00' });
  for (const [local, available] of [
    ['2026-10-30T01:00:00+01:00', false],
    ['2026-10-30T21:59:00+01:00', false],
    ['2026-10-30T22:00:00+01:00', true],
    ['2026-10-31T01:59:00+01:00', true],
    ['2026-10-31T02:00:00+01:00', false],
    ['2026-10-31T22:00:00+01:00', false],
  ] as const)
    assert.equal(eligible(x, new Date(local)), available, local);
});
test('unresolved exceptions and invalid clock values cannot become regular prices', () => {
  for (const condition of [
    'Regular price; except on match days',
    'Regular price; excludes major events',
    'Regular price; gäller ej helgdagar',
    'Regular price; Friday 16:99–18:00',
    'Regular price; Friday 24:00–26:00',
  ])
    assert.equal(
      eligible(o({ condition }), new Date('2026-10-30T17:00:00+01:00')),
      false,
      condition,
    );
});
test('weekday names immediately followed by a clock still constrain the service day', () => {
  const x = o({ condition: 'Happy hour Friday16:00–18:00' });
  assert.equal(eligible(x, new Date('2026-10-30T17:00:00+01:00')), true);
  assert.equal(eligible(x, new Date('2026-10-31T17:00:00+01:00')), false);
});
test('research notes excluding other products or explaining glass-size exceptions do not restrict this price', () => {
  for (const condition of [
    'Regular operator menu price; alcohol-free section and cider excluded.',
    'Regular operator menu price; Burst IPA has its own explicit 40cl exception.',
  ])
    assert.equal(
      eligible(o({ condition }), new Date('2026-10-30T17:00:00+01:00')),
      true,
      condition,
    );
});
test('Norwegian between-times and weekday ranges include intermediate days', () => {
  const x = o({ condition: 'Gyldig mellom 20:00 og 23:00, torsdag - lørdag' });
  assert.equal(eligible(x, new Date('2026-10-16T19:00Z')), true);
  assert.equal(eligible(x, new Date('2026-10-16T12:00Z')), false);
  assert.equal(eligible(x, new Date('2026-10-18T19:00Z')), false);
  const y = o({ condition: 'Gyldig før kl 19:00, onsdag - mandag' });
  assert.equal(eligible(y, new Date('2026-10-18T14:00Z')), true);
  assert.equal(eligible(y, new Date('2026-10-20T14:00Z')), false);
});
test('official menu replaces all older guide prices, including timed specials', () => {
  const v = {
    offers: [
      o({ id: 'old', price: 48 }),
      o({ id: 'menu', sourceKind: 'menu', price: 54 }),
      o({ id: 'special', price: 39, condition: 'Gyldig frem til kl 21' }),
    ],
  } as Venue;
  assert.equal(cheapest(v, new Date('2026-10-16T20:00Z'))?.id, 'menu');
  assert.equal(cheapest(v, new Date('2026-10-16T18:00Z'))?.id, 'menu');
});

test('ineligible official price does not resurrect an obsolete guide price', () => {
  const v = {
    offers: [
      o({ id: 'guide', price: 39 }),
      o({
        id: 'menu',
        sourceKind: 'menu',
        price: 54,
        condition: 'Gyldig tirsdag hele åpningstiden',
      }),
    ],
  } as Venue;
  assert.equal(cheapest(v, new Date('2026-10-16T18:00Z')), undefined);
});

test('German EUR offers keep decimal comparisons and CET/CEST boundaries without granting restricted prices', () => {
  const offer = o({ currency: 'EUR', price: 4.5, ml: 400 });
  assert.equal(perHalf(offer), 5.625);
  const venue = {
    offers: [offer, o({ id: 'half', currency: 'EUR', price: 5.5, ml: 500 })],
  } as Venue;
  assert.equal(cheapest(venue, new Date())?.id, 'half');
  const timed = { ...offer, condition: 'Happy hour Friday 16–18' };
  for (const [inside, outside] of [
    ['2026-07-17T15:59:00Z', '2026-07-17T16:00:00Z'],
    ['2026-12-18T16:59:00Z', '2026-12-18T17:00:00Z'],
  ]) {
    assert.equal(eligible(timed, new Date(inside)), true);
    assert.equal(eligible(timed, new Date(outside)), false);
    assert.equal(eligible(timed, new Date(inside), true), false);
  }
  for (const condition of [
    'Regular price; restaurant-only',
    'Regular price; meal required',
    'Regular price; food purchase required',
    'Members only',
    'Booking required',
  ])
    assert.equal(eligible({ ...offer, condition }, new Date()), false);
});

test('UK GBP offers evaluate happy hours in Europe/London time across BST', () => {
  const timed = o({ currency: 'GBP', price: 5, ml: 568, condition: 'Happy hour Friday 16–18' });
  for (const [inside, outside] of [
    ['2026-07-17T16:59:00Z', '2026-07-17T17:00:00Z'],
    ['2026-12-18T17:59:00Z', '2026-12-18T18:00:00Z'],
  ]) {
    assert.equal(eligible(timed, new Date(inside)), true);
    assert.equal(eligible(timed, new Date(outside)), false);
  }
});
