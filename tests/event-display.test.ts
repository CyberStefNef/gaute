import test from 'node:test';
import assert from 'node:assert/strict';
import { eventWhenLabel } from '../src/lib/event-display';
test('upcoming timed events display their event timezone rather than the device timezone', () => {
  const when = { kind: 'time' as const, start: Date.UTC(2026, 9, 23, 20), timeZone: 'Asia/Tokyo' };
  const label = eventWhenLabel(when, 'en-GB');
  assert.match(label, /24\/10\/2026/);
  assert.match(label, /05:00/);
  assert.equal(
    eventWhenLabel({ kind: 'date', date: '2026-10-23', timeZone: 'Asia/Tokyo' }),
    '2026-10-23',
  );
});

test('plan summaries use human days and omit redundant timezone identifiers', async () => {
  const { planWhenLabel } = await import('../src/lib/event-display');
  const { createTranslator } = await import('../src/lib/i18n');
  const t = createTranslator('en').t,
    now = Date.UTC(2026, 9, 26, 12);
  assert.equal(
    planWhenLabel(
      { kind: 'date', date: '2026-10-26', timeZone: 'Europe/Stockholm' },
      'en-GB',
      now,
      'Europe/Stockholm',
      t,
    ),
    'Tonight · Time undecided',
  );
  assert.equal(
    planWhenLabel(
      { kind: 'date', date: '2026-10-27', timeZone: 'Europe/Stockholm' },
      'en-GB',
      now,
      'Europe/Stockholm',
      t,
    ),
    'Tomorrow · Time undecided',
  );
  assert.equal(
    planWhenLabel(
      { kind: 'time', start: Date.UTC(2026, 9, 26, 18), timeZone: 'Europe/Oslo' },
      'en-GB',
      now,
      'Europe/Stockholm',
      t,
    ),
    'Tonight · 19:00',
  );
  assert.equal(
    planWhenLabel(
      { kind: 'time', start: Date.UTC(2026, 9, 26, 18), timeZone: 'Europe/Oslo' },
      'en-GB',
      now,
      'America/New_York',
      t,
    ),
    'Tonight · 19:00 · Oslo time',
  );
  assert.match(
    planWhenLabel(
      { kind: 'date', date: '2027-01-01', timeZone: 'Europe/Stockholm' },
      'nb-NO',
      now,
      'Europe/Stockholm',
      t,
    ),
    /2027/,
  );
});
