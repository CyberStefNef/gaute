import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cheapest, eligible, type Offer, type Venue } from '../src/lib/domain';
import type { Currency } from '../src/lib/cities';
import { offerConditionText, offerSchedule, scheduleApplies } from '../src/lib/offer-schedule';
import { publicOffer } from '../src/lib/public-prices';
import { priceAvailabilityLabel } from '../src/lib/price-display';
import { searchVenues } from '../src/lib/venue-search';
import { corridorStops } from '../src/lib/routes';

const WEEK = 7 * 1440;
type Service = { days: number[]; start: number; end: number };
type Example = { condition: string; service: Service[] };
const english = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const allDays = [0, 1, 2, 3, 4, 5, 6];
const offer = (condition: string, overrides: Partial<Offer> = {}): Offer => ({
  id: 'schedule-fixture',
  beer: 'Pils',
  price: 50,
  ml: 500,
  checkedAt: '2026-10-16',
  condition,
  source: 'https://example.org/menu',
  sourceKind: 'menu',
  ...overrides,
});
const venue = (price: Offer): Venue => ({
  id: 'schedule-fixture',
  name: 'Schedule fixture',
  address: 'Oslo',
  city: 'oslo',
  latitude: 59.9139,
  longitude: 10.7522,
  offers: [price],
});
const walk = {
  distance: 200,
  duration: 200,
  coordinates: [
    [10.7512, 59.9139],
    [10.7532, 59.9139],
  ] as [number, number][],
};

// The oracle paints literal service intervals onto a cyclic week. It never parses
// condition text or asks the implementation which day owns an overnight tail.
function calendar(service: Service[]) {
  const active = new Uint8Array(WEEK);
  for (const { days, start, end } of service) {
    const duration = (end > start ? end : end + 1440) - start;
    for (const day of days)
      for (let elapsed = 0; elapsed < duration; elapsed++)
        active[(day * 1440 + start + elapsed) % WEEK] = 1;
  }
  return active;
}
const stamp = (minute: number) =>
  `${Math.floor(minute / 60)}`.padStart(2, '0') + ':' + `${minute % 60}`.padStart(2, '0');

const examples: Example[] = [
  {
    condition: 'Regular price; weekdays from 14:00; weekends from 11:00',
    service: [
      { days: [1, 2, 3, 4, 5], start: 840, end: 1440 },
      { days: [0, 6], start: 660, end: 1440 },
    ],
  },
  {
    condition: 'Regular price; Monday–Friday 12–14 and 17–19; Saturday all day',
    service: [
      { days: [1, 2, 3, 4, 5], start: 720, end: 840 },
      { days: [1, 2, 3, 4, 5], start: 1020, end: 1140 },
      { days: [6], start: 0, end: 1440 },
    ],
  },
  {
    condition: 'Regular price; fredag–mandag 22:15–02:45',
    service: [{ days: [5, 6, 0, 1], start: 1335, end: 165 }],
  },
  {
    condition: 'Regular price; Friday and Saturday; 16:15–18:45',
    service: [{ days: [5, 6], start: 975, end: 1125 }],
  },
  { condition: 'Regular price; before 00:01', service: [{ days: allDays, start: 0, end: 1 }] },
  {
    condition: 'Regular price; Friday 23:59–24:00',
    service: [{ days: [5], start: 1439, end: 1440 }],
  },
  {
    condition: 'Regular price; søndag, tirsdag og torsdag hele åpningstiden',
    service: [{ days: [0, 2, 4], start: 0, end: 1440 }],
  },
];
// Deterministic cross-product: every start/end weekday, wrapping ranges, minute
// precision, midnight, split windows and mixed all-day/clock clauses.
for (let startDay = 0; startDay < 7; startDay++) {
  for (let length = 1; length <= 7; length++) {
    const selected = Array.from({ length }, (_, i) => (startDay + i) % 7);
    const endDay = selected.at(-1)!;
    for (const [start, end] of [
      [0, 1],
      [465, 1079],
      [1337, 143],
      [1439, 1440],
    ]) {
      examples.push({
        condition: `Regular price; ${english[startDay]}–${english[endDay]} ${stamp(start)}–${stamp(end)}`,
        service: [{ days: selected, start, end }],
      });
    }
  }
}
// All 127 nonempty weekday subsets, including disconnected sets. Pairing every
// two different weekdays also catches a parser that unions unrelated clocks.
for (let mask = 1; mask < 128; mask++) {
  const selected = allDays.filter((day) => mask & (1 << day));
  examples.push({
    condition: `Regular price; ${selected.map((day) => english[day]).join(', ')} 10:00–11:00 and 22:00–02:00`,
    service: [
      { days: selected, start: 600, end: 660 },
      { days: selected, start: 1320, end: 120 },
    ],
  });
}
for (const first of allDays)
  for (const second of allDays)
    if (first !== second)
      for (const separator of ['; ', ' and '])
        examples.push({
          condition: `Regular price; ${english[first]} 16:13–18:47${separator}${english[second]} 22:00–02:00`,
          service: [
            { days: [first], start: 973, end: 1127 },
            { days: [second], start: 1320, end: 120 },
          ],
        });

test('weekly schedule cross-product matches an independent calendar at every minute', () => {
  for (const example of examples) {
    const parsed = offerSchedule(offerConditionText(example.condition));
    assert.equal(parsed.unresolved, false, example.condition);
    const expected = calendar(example.service);
    for (let minute = 0; minute < WEEK; minute++) {
      const actual = scheduleApplies(parsed, Math.floor(minute / 1440), minute % 1440);
      if (actual !== !!expected[minute])
        assert.fail(
          `${example.condition}: day ${Math.floor(minute / 1440)}, minute ${minute % 1440}: expected ${!!expected[minute]}, got ${actual}`,
        );
    }
  }
});

const aliases = [
  ['Sunday', 'Sun', 'søndag', 'söndag', 'søn'],
  ['Monday', 'Mon', 'mandag', 'måndag', 'man'],
  ['Tuesday', 'Tue', 'tirsdag', 'tisdag', 'tir'],
  ['Wednesday', 'Wed', 'onsdag', 'ons'],
  ['Thursday', 'Thu', 'torsdag', 'tor'],
  ['Friday', 'Fri', 'fredag', 'fre'],
  ['Saturday', 'Sat', 'lørdag', 'lördag', 'lør'],
].map((names) => [...names, names[0] + 's']);
test('weekday language aliases and all-day words share the same full-week meaning', () => {
  for (const [day, names] of aliases.entries()) {
    for (const name of names) {
      for (const suffix of ['16:13–18:47', ' all day', ' hele dagen', ' hela dagen']) {
        const timed = suffix.includes('16:');
        const expected = calendar([
          { days: [day], start: timed ? 973 : 0, end: timed ? 1127 : 1440 },
        ]);
        const condition = `Regular price; ${name}${suffix}`;
        const parsed = offerSchedule(offerConditionText(condition));
        assert.equal(parsed.unresolved, false, condition);
        for (let minute = 0; minute < WEEK; minute++) {
          if (
            scheduleApplies(parsed, Math.floor(minute / 1440), minute % 1440) !== !!expected[minute]
          )
            assert.fail(`${condition}: minute of week ${minute}`);
        }
      }
    }
  }
});

// Sunday 2026-11-01 begins a week entirely in CET. Offsets are explicit; tests
// must behave identically under UTC, American and Scandinavian process TZs.
const sunday = Date.parse('2026-11-01T00:00:00+01:00');
test('service boundary truth reaches public offers, search and route candidates', () => {
  for (const example of examples.slice(0, 7)) {
    const expected = calendar(example.service);
    const points = new Set([0, WEEK - 1]);
    for (let minute = 1; minute < WEEK; minute++)
      if (expected[minute] !== expected[minute - 1]) {
        points.add(minute - 1);
        points.add(minute);
      }
    for (const point of points) {
      for (const seconds of [0, 59]) {
        const date = new Date(sunday + (point * 60 + seconds) * 1000);
        const applies = !!expected[point];
        for (const price of [offer(example.condition), publicOffer(offer(example.condition))]) {
          const pub = venue(price);
          assert.equal(
            eligible(price, date),
            applies,
            `${example.condition} ${date.toISOString()}`,
          );
          assert.equal(eligible(price, date, true), applies, example.condition);
          assert.equal(!!cheapest(pub, date), applies, example.condition);
          assert.equal(
            !!searchVenues([pub], { query: '', date })[0]?.offer,
            applies,
            example.condition,
          );
          assert.equal(
            corridorStops([pub], walk, date, 300, false, 0, 'oslo').length,
            Number(applies),
            example.condition,
          );
        }
      }
    }
  }
});

test('CET/CEST currency fallbacks respect both DST transitions, including repeated hours', () => {
  for (const currency of [undefined, 'NOK', 'SEK', 'DKK', 'EUR'] as const) {
    const price = offer('Regular price; Sunday 02:00–03:00', { currency });
    for (const [utc, expected] of [
      ['2026-03-29T00:59:59Z', false],
      ['2026-03-29T01:00:00Z', false],
      ['2026-10-25T00:00:00Z', true],
      ['2026-10-25T00:59:59Z', true],
      ['2026-10-25T01:00:00Z', true],
      ['2026-10-25T01:59:59Z', true],
      ['2026-10-25T02:00:00Z', false],
    ] as const)
      assert.equal(eligible(price, new Date(utc)), expected, `${currency} ${utc}`);
  }
});

// Unsupported recurrence, ambiguous/invalid clocks and unresolved qualifiers
// require evidence rather than a guessed recurring public price.
const unsupported = [
  ['every other Friday 16–18', '2026-10-30T17:00:00+01:00'],
  ['first Friday of each month 16–18', '2026-10-30T17:00:00+01:00'],
  ['not available Sundays', '2026-11-01T17:00:00+01:00'],
  ['Friday 4–6 pm', '2026-10-30T05:00:00+01:00'],
  ['Friday 16–18 UTC', '2026-10-30T16:00:00+01:00'],
  ['Friday -1–18', '2026-10-30T17:00:00+01:00'],
  ['Friday 116–118', '2026-10-30T17:00:00+01:00'],
  ['Friday 16:00–18:00 and from 20:00', '2026-10-30T17:00:00+01:00'],
  ['condition unknown — check venue', '2026-10-30T17:00:00+01:00'],
  ['current tariff unconfirmed', '2026-10-30T17:00:00+01:00'],
  ['each third Friday 16–18', '2026-10-30T17:00:00+01:00'],
  ['alternate Fridays 16–18', '2026-10-30T17:00:00+01:00'],
  ['Friday 16–18 on odd weeks', '2026-10-30T17:00:00+01:00'],
  ['no Sundays', '2026-11-01T17:00:00+01:00'],
  ['ikke søndag', '2026-11-01T17:00:00+01:00'],
  ['Friday from 116', '2026-10-30T17:00:00+01:00'],
  ['Friday until 118', '2026-10-30T10:00:00+01:00'],
  ['Friday 16:0–18:00', '2026-10-30T17:00:00+01:00'],
  ['Friday 16:00–18:000', '2026-10-30T17:00:00+01:00'],
  ['Friday 16 to 18', '2026-10-30T12:00:00+01:00'],
  ['Friday at 16:00', '2026-10-30T12:00:00+01:00'],
  ['Friday 16–18 and 20 to 22', '2026-10-30T17:00:00+01:00'],
  ['Friday 16–18 and 20:00', '2026-10-30T17:00:00+01:00'],
  ['from -1', '2026-10-30T17:00:00+01:00'],
  ['until 118', '2026-10-30T10:00:00+01:00'],
  ['from 20h30', '2026-10-30T21:00:00+01:00'],
] as const;
for (const [qualifier, local] of unsupported) {
  test(`unsupported applicability stays conservative: ${qualifier}`, () => {
    const price = offer(`Regular price; ${qualifier}`);
    const date = new Date(local);
    for (const projected of [price, publicOffer(price)]) {
      const pub = venue(projected);
      assert.equal(eligible(projected, date), false, qualifier);
      assert.equal(eligible(projected, date, true), false, qualifier);
      assert.equal(
        priceAvailabilityLabel(projected, date),
        'Check access and availability',
        qualifier,
      );
      assert.equal(cheapest(pub, date), undefined, qualifier);
      assert.equal(searchVenues([pub], { query: '', date })[0]?.offer, undefined, qualifier);
      assert.deepEqual(corridorStops([pub], walk, date, 300, false, 0, 'oslo'), [], qualifier);
    }
  });
}

test('malformed clock fields cannot be salvaged as shorter hours or minutes', () => {
  const invalid = ['-1', '25', '99', '116', '016', '16:0', '16:000', '16:60', '16:99'];
  const dates = [0, 5, 11, 17, 23].map(
    (hour) => new Date(`2026-10-30T${String(hour).padStart(2, '0')}:00:00+01:00`),
  );
  for (const value of invalid)
    for (const clock of [`${value}–18:00`, `16:00–${value}`, `from ${value}`, `until ${value}`])
      for (const qualifier of ['', 'Friday ']) {
        const condition = `Regular price; ${qualifier}${clock}`;
        const price = offer(condition);
        for (const date of dates) assert.equal(eligible(price, date), false, condition);
      }
  for (const clock of ['24:00–02:00', '16:00–24:01', '16:00–16:00', '00:00–00:00']) {
    const price = offer(`Regular price; Friday ${clock}`);
    for (const date of dates) assert.equal(eligible(price, date), false, clock);
  }
});

const restrictions = [
  'Student price',
  'Members only',
  'NightPay discount',
  'restaurant-only',
  'meal required',
  'food purchase required',
  'Booking required',
  'Private event',
  'Admission ticket required',
  'Takeaway only',
  'Delivery only',
  'Pickup price',
  'Sold out',
  'Historical price',
  'Summer season',
  'Selected dates only',
  'except public holidays',
  'excludes match days',
  'availability unknown',
  'applicability unresolved',
  'schedule not confirmed',
];
test('restriction families cannot be relaxed by a regular label or a matching weekly schedule', () => {
  const date = new Date('2026-10-30T17:00:00+01:00');
  for (const restriction of restrictions)
    for (const base of ['Regular price', 'Regular price; Friday 16–18', 'Happy hour Friday 16–18'])
      for (const condition of [`${base}; ${restriction}`, `${restriction}; ${base}`]) {
        const price = offer(condition);
        assert.equal(eligible(price, date), false, condition);
        assert.equal(eligible(publicOffer(price), date), false, condition);
      }
});

test('evidence metadata cannot become weekly applicability or waive an actual restriction', () => {
  const date = new Date('2026-10-30T17:00:00+01:00');
  for (const fields of [
    { checkedAt: '2026-12-25' },
    { sourcePublishedAt: '2026-12-25' },
    { sourceObservedAt: '2026-12-25' },
    { source: 'https://example.org/student-members-only/2026/12/25/menu.pdf' },
    { menuBeer: 'Christmas December Student Pils' },
    {
      sourceKind: 'guide' as const,
      sourcePublishedAt: '2026-12-25',
      sourceObservedAt: '2026-12-24',
    },
  ]) {
    for (const [condition, expected] of [
      ['Regular menu price', true],
      ['Regular price; Friday 16–18', true],
      ['Regular price; Sunday 16–18', false],
      ['Regular price; Members only', false],
    ] as const) {
      const price = offer(condition, fields);
      assert.equal(eligible(price, date), expected, JSON.stringify(fields) + condition);
      assert.equal(
        eligible(publicOffer(price), date),
        expected,
        JSON.stringify(fields) + condition,
      );
    }
  }
});

test('public projection preserves eligibility for every seed offer across a local week and DST boundaries', () => {
  const snapshots = [
    ...Array.from({ length: 7 }, (_, day) => new Date(sunday + (day * 1440 + 1020) * 60000)),
    new Date('2026-03-29T01:00:00Z'),
    new Date('2026-10-25T01:00:00Z'),
  ];
  let count = 0;
  for (const city of ['oslo', 'alesund', 'gothenburg', 'malmo', 'lund', 'copenhagen']) {
    const data = JSON.parse(readFileSync(`src/data/${city}.json`, 'utf8')) as
      | Venue[]
      | { venues: Venue[] };
    for (const pub of Array.isArray(data) ? data : data.venues)
      for (const raw of pub.offers) {
        const currency = (
          city === 'copenhagen'
            ? 'DKK'
            : ['gothenburg', 'malmo', 'lund'].includes(city)
              ? 'SEK'
              : 'NOK'
        ) as Currency;
        const price = { ...raw, currency };
        const projected = publicOffer(price);
        for (const date of snapshots)
          for (const regularOnly of [false, true])
            assert.equal(
              eligible(projected, date, regularOnly),
              eligible(price, date, regularOnly),
              `${city}/${price.id} ${date.toISOString()} regular=${regularOnly}`,
            );
        count++;
      }
  }
  assert.ok(
    count > 10000,
    'the full seed catalogue, including unpriced/qualified families, must be visited',
  );
});
