import test from 'node:test';
import assert from 'node:assert/strict';
import { eligible, type Offer } from '../src/lib/domain';
import { syntheticCatalogue } from './fixtures/catalogue';

// 2026-11-06 is a Friday; Oslo is UTC+1 in November.
const oslo = (hour: number, minute = 0) => new Date(Date.UTC(2026, 10, 6, hour - 1, minute));

function regularOffer(): Offer {
  const offer = syntheticCatalogue.venues
    .flatMap((venue) => venue.offers)
    .find(
      (candidate) =>
        candidate.currency === 'NOK' &&
        !candidate.priceEstimate &&
        eligible(candidate, oslo(12), true) &&
        eligible(candidate, oslo(23), true),
    );
  assert.ok(offer, 'the bundled catalogue has an ordinary NOK price');
  return offer;
}

test('a cached time-limited offer keeps following the live clock', () => {
  const happyHour: Offer = { ...regularOffer(), condition: 'Happy hour 16-18' };
  const times = [15, 16, 17, 18, 19, 17, 15, 16];
  assert.deepEqual(
    times.map((hour) => eligible(happyHour, oslo(hour))),
    [false, true, true, false, false, true, false, true],
  );
  assert.equal(eligible(happyHour, oslo(17, 59)), true);
  // A happy-hour price is never an ordinary price, whatever the time.
  assert.equal(eligible(happyHour, oslo(17), true), false);
});

test('weekday windows follow the offer currency time zone after caching', () => {
  const base = regularOffer();
  const weekdays: Offer = { ...base, condition: 'Mandag-fredag 15-17' };
  // Friday 16:30 in Oslo, then Saturday 16:30.
  assert.equal(eligible(weekdays, oslo(16, 30)), true);
  assert.equal(eligible(weekdays, new Date(Date.UTC(2026, 10, 7, 15, 30))), false);
  assert.equal(eligible(weekdays, oslo(16, 30)), true);
  const swedish: Offer = { ...weekdays, currency: 'SEK' };
  assert.equal(eligible(swedish, oslo(16, 30)), true);
});

test('an ordinary price and an invalid one keep their answers across scans', () => {
  const regular = regularOffer();
  for (const hour of [1, 9, 13, 22]) assert.equal(eligible(regular, oslo(hour), true), true);
  const soldOut: Offer = { ...regular, condition: 'Sold out' };
  for (const hour of [1, 13]) assert.equal(eligible(soldOut, oslo(hour)), false);
});
