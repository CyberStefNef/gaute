import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LocalUsage,
  sanitizeLocalUsage,
  usageSummary,
  type LocalUsageData,
  type UsageMetric,
} from '../src/lib/local-usage-policy';

const now = Date.parse('2026-10-16T12:00:00Z');
function memory(initial: unknown = null) {
  let value = initial;
  return {
    read: async () => value,
    write: async (next: LocalUsageData) => {
      value = structuredClone(next);
    },
    saved: () => value,
  };
}

test('local usage defaults off and records nothing before a saved opt-in', async () => {
  const storage = memory();
  const usage = new LocalUsage(storage, () => now);
  usage.record('beer_added');
  await usage.load();
  usage.screen('/join#secret');
  assert.equal(usage.snapshot().enabled, false);
  assert.deepEqual(usage.snapshot().days, []);
});

test('local counters retain only allowed daily counts with no event payload or identifiers', async () => {
  const usage = new LocalUsage(memory(), () => now);
  await usage.load();
  await usage.setEnabled(true);
  usage.screen('/venue/private-id?gps=59,10#invite=secret');
  usage.record('beer_added');
  usage.record('beer_added');
  usage.record('email=private@example.com' as UsageMetric);
  const report = JSON.parse(usage.report());
  assert.deepEqual(report.days, [
    { day: '2026-10-16', counts: { 'screen.venue': 1, beer_added: 2 } },
  ]);
  assert.deepEqual(report.totals, { 'screen.venue': 1, beer_added: 2 });
  assert.ok(!/private|gps|invite|secret|distinct_id|session_id|email/.test(usage.report()));
  await usage.setEnabled(false);
  usage.record('route_started');
  assert.equal(usageSummary(usage.snapshot()).route_started, undefined);
});

test('retention drops old/future days and sanitizes unknown stored properties and counters', () => {
  const data = sanitizeLocalUsage(
    {
      version: 1,
      enabled: true,
      name: 'private',
      days: [
        { day: '2026-09-16', counts: { beer_added: 1 } },
        { day: '2026-09-17', counts: { beer_added: 2, private: 'secret' } },
        { day: '2026-10-16', counts: { route_started: 4, beer_added: -3, route_failed: 1.5 } },
        { day: '2026-09-31', counts: { beer_added: 999 } },
        { day: '2026-10-17', counts: { beer_added: 6 } },
      ],
    },
    now,
  );
  assert.deepEqual(data, {
    version: 1,
    enabled: true,
    days: [
      { day: '2026-09-17', counts: { beer_added: 2 } },
      { day: '2026-10-16', counts: { route_started: 4 } },
    ],
  });
  assert.equal('name' in data, false);
});

test('delete stops immediately and late pending writes cannot restore deleted counters', async () => {
  const storage = memory();
  const usage = new LocalUsage(storage, () => now);
  await usage.load();
  await usage.setEnabled(true);
  for (let i = 0; i < 20; i++) usage.record('beer_added');
  const clearing = usage.clear();
  usage.record('beer_added');
  assert.equal(usage.snapshot().enabled, false);
  assert.deepEqual(usage.snapshot().days, []);
  await clearing;
  assert.deepEqual(storage.saved(), { version: 1, enabled: false, days: [] });
  const reloaded = new LocalUsage(storage, () => now);
  await reloaded.load();
  assert.deepEqual(reloaded.snapshot().days, []);
  assert.equal(reloaded.snapshot().enabled, false);
});

test('unavailable storage fails closed without affecting app callers', async () => {
  const usage = new LocalUsage(
    {
      read: async () => {
        throw new Error('blocked');
      },
      write: async () => {
        throw new Error('blocked');
      },
    },
    () => now,
  );
  await usage.load();
  usage.record('route_failed');
  assert.equal(usage.snapshot().enabled, false);
  assert.ok(usage.snapshot().error);
  await usage.setEnabled(true);
  assert.equal(usage.snapshot().enabled, false);
});

test('counts are pruned when the device is used again after a long absence', async () => {
  let clock = now;
  const storage = memory();
  const usage = new LocalUsage(storage, () => clock);
  await usage.load();
  await usage.setEnabled(true);
  usage.record('beer_added');
  clock += 31 * 86400_000;
  usage.record('route_started');
  assert.deepEqual(usageSummary(usage.snapshot()), { route_started: 1 });
  assert.equal(usage.snapshot().days.length, 1);
});
