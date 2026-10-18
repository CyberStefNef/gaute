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
