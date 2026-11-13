import test from 'node:test';
import assert from 'node:assert/strict';
import {
  activeMapFilterCount,
  budgetPresets,
  DEFAULT_MAP_FILTERS,
  filterOfferDate,
  parseFilterTime,
} from '../src/lib/map-filters';
import { displayPrice } from '../src/lib/currency';
import { searchVenues } from '../src/lib/venue-search';
import type { Venue } from '../src/lib/domain';

test('chosen times accept 24-hour input and reject invalid clock values', () => {
  for (const [input, expected] of [
    ['18:30', '18:30'],
    ['930', '09:30'],
    ['0930', '09:30'],
    [' 0:00 ', '00:00'],
    ['23:59', '23:59'],
  ]) {
    assert.equal(parseFilterTime(input), expected);
  }
  for (const value of ['', '24:00', '12:60', '-1:30', '9', '6pm', '18:30:00'])
    assert.equal(parseFilterTime(value), null);
});

test('custom times use today at the venue and handle daylight saving changes', () => {
  const now = new Date('2026-10-17T22:30:00Z');
  assert.equal(filterOfferDate('now', now, 'Europe/Oslo'), now);
  for (const zone of ['Europe/Oslo', 'Europe/Stockholm', 'Europe/Copenhagen']) {
    assert.equal(filterOfferDate('18:30', now, zone)?.toISOString(), '2026-10-18T16:30:00.000Z');
    assert.equal(
      filterOfferDate('01:30', new Date('2026-03-29T12:00:00Z'), zone)?.toISOString(),
      '2026-03-29T00:30:00.000Z',
    );
    assert.equal(
      filterOfferDate('03:30', new Date('2026-03-29T12:00:00Z'), zone)?.toISOString(),
      '2026-03-29T01:30:00.000Z',
    );
    assert.equal(filterOfferDate('02:30', new Date('2026-03-29T12:00:00Z'), zone), null);
    const repeated = filterOfferDate('02:30', new Date('2026-10-25T12:00:00Z'), zone)!;
    assert.equal(
      new Intl.DateTimeFormat('en-GB', {
        timeZone: zone,
        hour: '2-digit',
        minute: '2-digit',
      }).format(repeated),
      '02:30',
    );
  }
});

test('budget presets use sensible amounts for each supported currency and defaults restrict nothing', () => {
  assert.deepEqual(budgetPresets('NOK'), [75, 100, 150]);
  assert.deepEqual(budgetPresets('SEK'), [75, 100, 150]);
  assert.deepEqual(budgetPresets('DKK'), [50, 75, 100]);
  assert.deepEqual(budgetPresets('EUR'), [7, 10, 15]);
  assert.deepEqual(budgetPresets('GBP'), [5, 6, 7]);
  assert.deepEqual(budgetPresets('USD'), [8, 10, 15]);
  assert.equal(activeMapFilterCount(DEFAULT_MAP_FILTERS), 0);
  assert.equal(
    activeMapFilterCount({
      time: '18:30',
      regular: true,
      beerId: 'litovel',
      budget: { amount: 100, currency: 'NOK' },
    }),
    4,
  );
});

test('time, deals, and glass choices select the matching price without treating normalized sizes as actual servings', () => {
  const venues: Venue[] = [
    {
      id: 'bar',
      name: 'Test Bar',
      address: 'Oslo',
      latitude: 59.9,
      longitude: 10.7,
      offers: [
        {
          id: 'small',
          beer: 'Pils',
          price: 40,
          ml: 400,
          condition: 'Regular',
          checkedAt: '2026-10-18',
          sourceKind: 'menu' as const,
        },
        {
          id: 'standard',
          beer: 'Pils',
          price: 100,
          ml: 500,
          condition: 'Regular',
          checkedAt: '2026-10-18',
          sourceKind: 'menu' as const,
        },
        {
          id: 'deal',
          beer: 'Pils',
          price: 60,
          ml: 500,
          condition: 'Happy hour 18:00–19:00',
          checkedAt: '2026-10-18',
          sourceKind: 'menu' as const,
        },
      ],
    },
  ];
  const date = filterOfferDate('18:30', new Date('2026-10-18T12:00:00Z'), 'Europe/Oslo')!;
  const options = { query: '', date };
  assert.equal(searchVenues(venues, options)[0].offer?.id, 'small');
  // A previously chosen clock time may disappear when the calendar reaches a DST change.
  assert.equal(searchVenues(venues, { ...options, date: null })[0].offer, undefined);
  assert.equal(searchVenues(venues, { ...options, exact: true })[0].offer?.id, 'deal');
  assert.equal(
    searchVenues(venues, { ...options, exact: true, regular: true })[0].offer?.id,
    'standard',
  );
  assert.equal(
    searchVenues(venues, {
      ...options,
      exact: true,
      date: filterOfferDate('19:30', date, 'Europe/Oslo')!,
    })[0].offer?.id,
    'standard',
  );
});

test('a budget compares converted amounts in one labelled currency across countries', () => {
  const venues: Venue[] = (['NOK', 'SEK', 'DKK', 'EUR'] as const).map((currency, index) => ({
    id: ['oslo-test', 'gothenburg-test', 'copenhagen-test', 'berlin-test'][index],
    name: 'Test',
    address: '',
    latitude: null,
    longitude: null,
    offers: [
      {
        id: currency,
        beer: 'Pils',
        price: currency === 'EUR' ? 4.5 : 100,
        ml: 500,
        currency,
        condition: 'Regular',
        checkedAt: '2026-10-18',
        sourceKind: 'menu' as const,
      },
    ],
  }));
  const results = searchVenues(venues, {
    query: '',
    date: new Date(),
    max: 10,
    priceAmount: (amount, source) => displayPrice(amount, source, 'EUR').amount,
  });
  for (const row of results) {
    const amount = displayPrice(
      row.venue.offers[0].price,
      row.venue.offers[0].currency!,
      'EUR',
    ).amount;
    assert.equal(!!row.offer, amount <= 10);
  }
  assert.equal(results.filter((row) => row.offer).length, 3);
});
