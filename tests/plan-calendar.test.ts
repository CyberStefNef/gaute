import test from 'node:test';
import assert from 'node:assert/strict';
import { calendarDays, localCalendarDate, planCalendarDates } from '../src/lib/plan-calendar';
import { regionalLocale } from '../src/lib/regional-format';

test('the calendar follows the phone first weekday across a leap-year boundary', () => {
  const monday = calendarDays('2028-02', 2),
    sunday = calendarDays('2028-02', 1);
  assert.equal(monday.length, 42);
  assert.equal(monday[0], '2028-01-31');
  assert.equal(sunday[0], '2028-01-30');
  assert.ok(monday.includes('2028-02-29'));
  assert.equal(new Set(monday).size, 42);
});
test('date-only plans keep their civil date, timed plans use the viewing timezone', () => {
  assert.deepEqual(
    planCalendarDates(
      { kind: 'date', date: '2026-10-27', timeZone: 'Asia/Tokyo' },
      'America/Los_Angeles',
    ),
    ['2026-10-27'],
  );
  const when = {
    kind: 'time' as const,
    start: Date.parse('2026-10-27T23:30Z'),
    end: Date.parse('2026-10-28T00:30Z'),
    timeZone: 'Europe/Oslo',
  };
  assert.deepEqual(planCalendarDates(when, 'UTC'), ['2026-10-27', '2026-10-28']);
  assert.deepEqual(planCalendarDates(when, 'Europe/Oslo'), ['2026-10-28']);
});
test('midnight end is exclusive and DST changes do not skip calendar days', () => {
  assert.deepEqual(
    planCalendarDates(
      {
        kind: 'time',
        start: Date.parse('2026-10-24T21:00Z'),
        end: Date.parse('2026-10-26T23:00Z'),
        timeZone: 'Europe/Oslo',
      },
      'Europe/Oslo',
    ),
    ['2026-10-24', '2026-10-25', '2026-10-26'],
  );
  assert.equal(localCalendarDate(Date.parse('2026-12-31T23:30Z'), 'Europe/Oslo'), '2027-01-01');
});
test('regional formatting uses the phone language and region independently of app translations', () => {
  assert.equal(regionalLocale('nb-NO', 'NO', 'en-GB'), 'nb-NO');
  assert.equal(regionalLocale('en-US', 'NO', 'nb-NO'), 'en-NO');
  assert.equal(regionalLocale('zh-Hant-TW', 'HK'), 'zh-Hant-HK');
  assert.equal(regionalLocale('not_a_locale', 'NO'), 'en-GB');
  assert.equal(
    new Intl.DateTimeFormat(regionalLocale('nb-NO', 'NO'), {
      timeZone: 'UTC',
      dateStyle: 'short',
    }).format(new Date('2026-10-27T12:00Z')),
    '27.10.2026',
  );
});
