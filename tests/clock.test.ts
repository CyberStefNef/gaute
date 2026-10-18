import test from 'node:test';
import assert from 'node:assert/strict';
import { osloClock } from '../src/lib/domain';

test('offer clocks follow changed dates and daylight saving boundaries', () => {
  const date = new Date('2026-10-25T00:30:00Z');
  assert.deepEqual(osloClock(date), { day: 0, minute: 150 });
  date.setTime(Date.parse('2026-10-25T01:30:00Z'));
  assert.deepEqual(osloClock(date), { day: 0, minute: 150 });
  date.setTime(Date.parse('2026-10-25T02:00:00Z'));
  assert.deepEqual(osloClock(date), { day: 0, minute: 180 });
});

test('thousands of price checks reuse native date formatters', () => {
  const original = Intl.DateTimeFormat;
  let allocations = 0;
  const counted = function (...args: ConstructorParameters<typeof Intl.DateTimeFormat>) {
    allocations++;
    return new original(...args);
  } as unknown as typeof Intl.DateTimeFormat;
  Intl.DateTimeFormat = counted;
  try {
    for (let i = 0; i < 4000; i++) {
      const date = new Date(Date.parse('2026-10-17T12:00:00Z') + i * 1000);
      for (const zone of ['Europe/Oslo', 'Europe/Stockholm', 'Europe/Copenhagen']) {
        assert.equal(osloClock(date, zone).day, 6);
      }
    }
    assert.ok(allocations <= 3, `Allocated ${allocations} native date formatters`);
  } finally {
    Intl.DateTimeFormat = original;
  }
});
