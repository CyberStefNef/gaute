import test from 'node:test';
import assert from 'node:assert/strict';
import { eventTimeCandidates, eventWhen, eventCivilInput } from '../src/lib/event-time';

test('event dates stay date-only and timed events resolve their named timezone', () => {
  assert.deepEqual(eventWhen('2026-11-13', '', 'Europe/Oslo'), {
    kind: 'date',
    date: '2026-11-13',
    timeZone: 'Europe/Oslo',
  });
  const timed = eventWhen('2026-11-14', '01:00', 'Europe/Oslo', 2);
  assert.deepEqual(timed, {
    kind: 'time',
    start: Date.UTC(2026, 10, 14, 0),
    end: Date.UTC(2026, 10, 14, 2),
    timeZone: 'Europe/Oslo',
  });
  assert.deepEqual(eventCivilInput(timed), {
    date: '2026-11-14',
    time: '01:00',
    timeZone: 'Europe/Oslo',
    durationHours: 2,
  });
});
test('nonexistent and repeated civil times are never silently guessed', () => {
  assert.deepEqual(eventTimeCandidates('2026-03-29', '02:30', 'Europe/Oslo'), []);
  assert.throws(() => eventWhen('2026-03-29', '02:30', 'Europe/Oslo'), /does not exist/);
  assert.deepEqual(eventTimeCandidates('2026-10-25', '02:30', 'Europe/Oslo'), [
    Date.UTC(2026, 9, 25, 0, 30),
    Date.UTC(2026, 9, 25, 1, 30),
  ]);
  assert.throws(() => eventWhen('2026-10-25', '02:30', 'Europe/Oslo'), /repeat/);
  const first = eventWhen('2026-10-25', '02:30', 'Europe/Oslo', 1, 'earlier'),
    second = eventWhen('2026-10-25', '02:30', 'Europe/Oslo', 1, 'later');
  assert.ok(first.kind === 'time' && second.kind === 'time');
  assert.equal(second.start - first.start, 3_600_000);
});
test('event time parsing rejects invalid dates, clock fields, zones and durations', () => {
  for (const [date, time] of [
    ['2026-02-30', '19:00'],
    ['2026-11-13', '24:00'],
    ['2026-11-13', '12:60'],
    ['bad', '19:00'],
  ])
    assert.throws(() => eventWhen(date, time, 'Europe/Oslo'));
  assert.throws(() => eventWhen('2026-11-13', '19:00', 'Invalid/Zone'));
  assert.throws(() => eventWhen('2026-11-13', '19:00', 'Europe/Oslo', 0));
  assert.throws(() => eventWhen('2026-11-13', '19:00', 'Europe/Oslo', 13));
});

test('editing an existing repeated local time preserves its selected occurrence', () => {
  const late = eventWhen('2026-10-25', '02:30', 'Europe/Oslo', 2, 'later');
  const input = eventCivilInput(late);
  assert.equal(input.occurrence, 'later');
  assert.deepEqual(
    eventWhen(input.date, input.time, input.timeZone, input.durationHours, input.occurrence),
    late,
  );
});
