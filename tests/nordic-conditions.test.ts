import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eligible, type Offer } from '../src/lib/domain';

const offer = (condition: string, currency: Offer['currency'] = 'SEK'): Offer => ({
  id: 'restricted',
  beer: 'Published draught beer',
  price: 45,
  ml: 300,
  currency,
  sourceKind: 'menu',
  checkedAt: '2026-10-17',
  condition,
});

test('a Friday and Saturday Swedish lunch menu applies only within its actual weekday and clock window', () => {
  const beer = offer('Lunchmeny · Fredag & lördag 12.00–15.00');
  assert.equal(eligible(beer, new Date('2026-10-16T10:00:00Z')), true);
  assert.equal(eligible(beer, new Date('2026-10-17T12:59:59Z')), true);
  assert.equal(eligible(beer, new Date('2026-10-17T13:00:00Z')), false);
  assert.equal(eligible(beer, new Date('2026-10-18T11:00:00Z')), false);
  assert.equal(eligible(beer, new Date('2026-10-17T11:00:00Z'), true), false);
});

test('Swedish weekday ranges and from/until wording retain their local-time restrictions', () => {
  const beer = offer('Måndag–torsdag från 16 till 19');
  assert.equal(eligible(beer, new Date('2026-10-20T14:00:00Z')), true);
  assert.equal(eligible(beer, new Date('2026-10-20T17:00:00Z')), false);
  assert.equal(eligible(beer, new Date('2026-10-23T15:00:00Z')), false);
});

test('Danish and English weekday names do not make timed deals valid on other days', () => {
  assert.equal(
    eligible(offer('Happy hour fredag 16–17', 'DKK'), new Date('2026-10-16T14:30:00Z')),
    true,
  );
  assert.equal(
    eligible(offer('Happy hour Friday 16–17', 'DKK'), new Date('2026-10-17T14:30:00Z')),
    false,
  );
  assert.equal(eligible(offer('Tisdag 16–18'), new Date('2026-10-20T15:00:00Z')), true);
  assert.equal(eligible(offer('Tisdag 16–18'), new Date('2026-10-19T15:00:00Z')), false);
});

test('lunch or happy-hour deals with missing hours and member/student restrictions remain excluded', () => {
  const date = new Date('2026-10-17T11:00:00Z');
  assert.equal(eligible(offer('Lunchmeny lördag · hours not stated'), date), false);
  assert.equal(eligible(offer('Happy hour Saturday · hours not stated'), date), false);
  assert.equal(eligible(offer('Members Saturday 12–15'), date), false);
  assert.equal(
    eligible(offer('NightPay+ paid membership (39DKK/month) required; until23:00', 'DKK'), date),
    false,
  );
  assert.equal(eligible(offer('Regular menu · membership required', 'DKK'), date, true), false);
  assert.equal(eligible(offer('Studerende fredag 12–15', 'DKK'), date), false);
});

test('a clock window never overrides admission, group or seasonal restrictions', () => {
  const date = new Date('2026-10-16T21:30:00Z');
  for (const condition of [
    'Friday–Saturday 23:00–04:00 · age 21+ · entry ticket may be required',
    'Regular menu · private booking only',
    'Friday 23:00–04:00 · minimum 10 persons',
    'Friday 23:00–04:00 · seasonal availability',
    'Friday 23:00–04:00 · October only',
    'Friday 23:00–04:00 · 2026-10-16 only',
  ])
    assert.equal(eligible(offer(condition, 'DKK'), date), false, condition);
});
