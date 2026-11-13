import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BUNDLED_RATES,
  SUPPORTED_CURRENCIES,
  createMapPriceFormatter,
  currencyPreference,
  deviceCurrency,
  displayPrice,
  parseExchangeRates,
  validCachedRates,
} from '../src/lib/currency';
import { searchVenues } from '../src/lib/venue-search';
import type { Venue } from '../src/lib/domain';

test('currency preference retains a supported choice and defaults to bar currency', () => {
  assert.deepEqual(currencyPreference(null), { mode: 'local', currency: null });
  assert.deepEqual(currencyPreference({ mode: 'personal', currency: 'SEK' }), {
    mode: 'personal',
    currency: 'SEK',
  });
  assert.deepEqual(currencyPreference({ mode: 'personal', currency: 'invalid' }), {
    mode: 'personal',
    currency: null,
  });
  assert.equal(deviceCurrency('DKK', 'NO'), 'DKK');
  assert.equal(deviceCurrency(null, 'SE'), 'SEK');
  assert.equal(deviceCurrency(null, 'DE'), 'EUR');
  assert.equal(deviceCurrency(null, null), null);
  assert.equal(deviceCurrency(null, 'GB'), 'GBP');
  assert.deepEqual(SUPPORTED_CURRENCIES, ['SEK', 'NOK', 'EUR', 'DKK', 'GBP', 'USD']);
  assert.equal(currencyPreference({ mode: 'personal', currency: 'GBP' }).currency, 'GBP');
  assert.equal(currencyPreference({ mode: 'personal', currency: 'CHF' }).currency, null);
  assert.equal(deviceCurrency('CHF', 'CH'), null);
});

test('map prices use whole kroner while smaller euro and dollar values retain a decimal', () => {
  for (const locale of ['en-GB', 'nb-NO']) {
    const format = createMapPriceFormatter(locale);
    for (const code of ['SEK', 'NOK', 'DKK']) {
      assert.equal(format(73.75, code), '74');
      assert.equal(format(73.25, code), '73');
    }
    assert.equal(format(6.25, 'EUR'), locale === 'nb-NO' ? '6,3' : '6.3');
    assert.equal(format(7.45, 'USD'), locale === 'nb-NO' ? '7,5' : '7.5');
  }
});

test('every selectable currency works offline for each bar currency without changing the source price', () => {
  for (const source of ['NOK', 'SEK', 'DKK']) {
    for (const target of SUPPORTED_CURRENCIES) {
      const result = displayPrice(75, source, target);
      assert.equal(result.currency, target);
      assert.ok(Number.isFinite(result.amount) && result.amount > 0);
      assert.ok(
        Math.abs(result.amount - (75 * BUNDLED_RATES.rates[target]) / BUNDLED_RATES.rates[source]) <
          1e-8,
      );
    }
  }
  assert.deepEqual(displayPrice(75, 'NOK', null), {
    amount: 75,
    currency: 'NOK',
    converted: false,
  });
  assert.deepEqual(displayPrice(75, 'SEK', 'SEK'), {
    amount: 75,
    currency: 'SEK',
    converted: false,
  });
});

test('exchange-rate refresh validates complete positive rates and retains usable saved rates offline', () => {
  const now = Date.parse('2026-10-19T12:00:00Z');
  const rows = Object.entries(BUNDLED_RATES.rates)
    .filter(([quote]) => quote !== 'EUR')
    .map(([quote, rate]) => ({ date: '2026-10-18', base: 'EUR', quote, rate }));
  const rates = parseExchangeRates(rows, now)!;
  assert.ok(rates);
  assert.equal(rates.fetchedAt, now);
  assert.equal(validCachedRates(rates, now + 86400000 * 30)?.rates.NOK, rates.rates.NOK);
  assert.equal(
    parseExchangeRates(
      rows.filter((row) => row.quote !== 'NOK'),
      now,
    ),
    null,
  );
  assert.equal(
    parseExchangeRates(
      rows.map((row) => ({ ...row, rate: row.quote === 'SEK' ? -1 : row.rate })),
      now,
    ),
    null,
  );
  assert.equal(validCachedRates({ ...rates, fetchedAt: now + 1 }, now), null);
  assert.equal(validCachedRates({ rates: null }, now), null);
});

test('maximum price uses the selected currency and leaves saved bar offers untouched', () => {
  const venue: Venue = {
    id: 'oslo-currency-test',
    name: 'Test bar',
    address: 'Oslo',
    latitude: 59.91,
    longitude: 10.75,
    offers: [
      {
        id: 'beer',
        beer: 'Pils',
        ml: 500,
        price: 75,
        currency: 'NOK',
        condition: 'Regular price',
        checkedAt: '2026-10-18',
        sourceKind: 'menu',
        source: 'https://example.org/menu',
      },
    ],
  };
  const price = displayPrice(75, 'NOK', 'EUR').amount;
  const options = {
    query: '',
    date: new Date('2026-10-18T12:00:00Z'),
    priceAmount: (amount: number, source: string) => displayPrice(amount, source, 'EUR').amount,
  };
  assert.equal(searchVenues([venue], { ...options, max: price + 0.01 })[0].offer?.price, 75);
  assert.equal(searchVenues([venue], { ...options, max: price - 0.01 })[0].offer, undefined);
  assert.equal(venue.offers[0].currency, 'NOK');
  assert.equal(venue.offers[0].price, 75);
});

test('EUR source amounts convert for comparison without losing their local decimal price', () => {
  assert.deepEqual(displayPrice(4.5, 'EUR', null), {
    amount: 4.5,
    currency: 'EUR',
    converted: false,
  });
  assert.deepEqual(displayPrice(4.5, 'EUR', 'EUR'), {
    amount: 4.5,
    currency: 'EUR',
    converted: false,
  });
  const converted = displayPrice(4.5, 'EUR', 'NOK');
  assert.equal(converted.amount, 4.5 * BUNDLED_RATES.rates.NOK);
  assert.equal(converted.currency, 'NOK');
  assert.equal(converted.converted, true);
});
