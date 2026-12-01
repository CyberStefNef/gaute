import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { convexTest } from 'convex-test';
import schema from '../convex/schema';
import { SocialModel } from '../convex/socialModel';
import { ensurePerson } from '../convex/personIdentity';
import { memoriesOn, memoryDates } from '../convex/memoryModel';
import type { Id } from '../convex/_generated/dataModel';

const HOUR = 3_600_000;
// 20:00 in Oslo (CET) on the given date.
const evening = (year: number, month: number, day: number) => Date.UTC(year, month - 1, day, 19);

async function database(context: TestContext) {
  delete process.env.GAUTE_SHARING_PAUSED;
  context.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: evening(2023, 11, 23) });
  const t = convexTest(schema, {
    '../convex/_generated/server.js': () => import('../convex/_generated/server.js'),
    '../convex/social.ts': () => import('../convex/social'),
    '../convex/people.ts': () => import('../convex/people'),
  });
  const [alice, bob] = await t.run(async (ctx) => {
    for (const [key, name] of [
      ['oslo:a', 'Tilt'],
      ['oslo:b', 'Pigalle'],
    ])
      await ctx.db.insert('venues', { key, name, city: 'oslo' });
    return Promise.all(['Alice', 'Bob'].map((name) => ensurePerson(ctx, `auth-${name}`)));
  });
  const checkIn = (person: Id<'people'>, venueId: string, at: number, timeZone = 'Europe/Oslo') => {
    context.mock.timers.setTime(at);
    return t.run(async (ctx) => {
      const model = new SocialModel(ctx, (await ctx.db.get(person))!);
      return model.checkIn({
        operationId: crypto.randomUUID(),
        venueId,
        occurredAt: at,
        timeZone,
        audience: 'private',
        privacyRevision: (await model.ghostStatus()).privacyRevision,
      });
    });
  };
  const memories = (person: Id<'people'>, date: string) =>
    t.run((ctx) => memoriesOn(ctx, person, date));
  return { t, alice, bob, checkIn, memories };
}

test('memories are the person’s own evenings on this night in earlier years', async (context) => {
  const { t, alice, bob, checkIn, memories } = await database(context);
  await checkIn(alice, 'oslo:a', evening(2023, 11, 23));
  await checkIn(alice, 'oslo:b', evening(2023, 11, 23) + HOUR);
  await checkIn(alice, 'oslo:b', evening(2024, 11, 23));
  // The night before and the night after are other memories.
  await checkIn(alice, 'oslo:a', evening(2025, 11, 22));
  await checkIn(alice, 'oslo:a', evening(2025, 11, 24));
  await checkIn(bob, 'oslo:a', evening(2025, 11, 23));
  // After midnight still belongs to the evening that started on the 23rd.
  await checkIn(alice, 'oslo:a', evening(2022, 11, 23) + 5 * HOUR);

  context.mock.timers.setTime(evening(2026, 11, 23));
  const found = await memories(alice, '2026-11-23');
  assert.deepEqual(
    found.map((memory) => [memory.yearsAgo, memory.date, memory.bars]),
    [
      [2, '2024-11-23', 1],
      [3, '2023-11-23', 2],
      [4, '2022-11-23', 1],
    ],
  );
  assert.deepEqual(
    found[1].stops.map((stop) => stop.venueName),
    ['Tilt', 'Pigalle'],
  );
  assert.equal(found[1].minutes, 60);
  assert.deepEqual(await memories(bob, '2026-11-23'), [
    {
      yearsAgo: 1,
      date: '2025-11-23',
      stops: [{ venueId: 'oslo:a', venueName: 'Tilt' }],
      bars: 1,
      minutes: 0,
    },
  ]);

  // A withdrawn visit is forgotten.
  await t.run(async (ctx) => {
    const visit = await ctx.db
      .query('visits')
      .withIndex('ownerTime', (q) => q.eq('ownerId', alice).eq('occurredAt', evening(2024, 11, 23)))
      .unique();
    await ctx.db.patch(visit!._id, { withdrawnAt: Date.now() });
  });
  assert.deepEqual(
    (await memories(alice, '2026-11-23')).map((memory) => memory.yearsAgo),
    [3, 4],
  );
});

test('memories find nights at the far ends of the clock', async (context) => {
  const { alice, bob, checkIn, memories } = await database(context);
  // 07:00 on the 23rd at UTC+14 is still the 22nd in UTC.
  await checkIn(alice, 'oslo:a', Date.UTC(2025, 10, 22, 17), 'Pacific/Kiritimati');
  // 05:00 on the 24th at UTC-11 belongs to the night of the 23rd, a day later in UTC.
  await checkIn(bob, 'oslo:b', Date.UTC(2025, 10, 24, 16), 'Pacific/Pago_Pago');
  context.mock.timers.setTime(evening(2026, 11, 23));
  for (const person of [alice, bob])
    assert.deepEqual(
      (await memories(person, '2026-11-23')).map((memory) => [memory.yearsAgo, memory.date]),
      [[1, '2025-11-23']],
    );
  assert.deepEqual(await memories(alice, '2026-11-22'), []);
  assert.deepEqual(await memories(bob, '2026-11-24'), []);
});

test('a leap-day evening is remembered on 28 February in other years', () => {
  assert.deepEqual(memoryDates('2025-02-28', 1), ['2024-02-28', '2024-02-29']);
  assert.deepEqual(memoryDates('2025-02-28', 2), ['2023-02-28']);
  assert.deepEqual(memoryDates('2028-02-29', 4), ['2024-02-29']);
  assert.deepEqual(memoryDates('2028-02-29', 1), []);
  assert.deepEqual(memoryDates('2028-02-28', 4), ['2024-02-28'], 'a leap year has its own 29th');
});
