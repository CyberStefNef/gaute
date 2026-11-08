import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cheapest } from '../src/lib/domain';
import { syntheticCatalogue } from './fixtures/catalogue';

test('synthetic menu observations remain selectable without a production dataset', () => {
  const venue = syntheticCatalogue.venues[0];
  assert.equal(cheapest(venue, new Date('2026-10-22T18:00Z'), true)?.price, 70);
});
test('branch schedules do not fill unsupported periods with another branch tariff', () => {
  const base = syntheticCatalogue.venues[0];
  const venue = {
    ...base,
    offers: [
      { ...base.offers[0], id: 'early', price: 71, condition: 'Friday 17-20' },
      { ...base.offers[0], id: 'late', price: 91, condition: 'Friday 20-23' },
    ],
  };
  assert.equal(cheapest(venue, new Date('2026-10-16T17:58Z'))?.price, 71);
  assert.equal(cheapest(venue, new Date('2026-10-16T18:00Z'))?.price, 91);
  assert.equal(cheapest(venue, new Date('2026-10-16T22:00Z')), undefined);
  assert.equal(cheapest(venue, new Date('2026-10-16T18:00Z'), true), undefined);
});
test('actual half-litre filtering distinguishes a larger serving from a literal half litre', () => {
  const base = syntheticCatalogue.venues[0];
  const venue = {
    ...base,
    offers: [
      { ...base.offers[0], id: 'large', price: 72, ml: 600 },
      { ...base.offers[0], id: 'half', price: 82, ml: 500 },
    ],
  };
  assert.equal(cheapest(venue, new Date(), true)?.ml, 600);
  assert.equal(cheapest(venue, new Date(), true, true)?.price, 82);
});
