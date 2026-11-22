import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { convexTest } from 'convex-test';
import schema from '../convex/schema';
import { SocialModel, type CheckInInput } from '../convex/socialModel';
import { ensurePerson } from '../convex/personIdentity';
import {
  MILESTONES,
  ownAchievements,
  publicRecord,
  revokeAchievementShares,
  shareAchievement,
} from '../convex/achievementModel';
import type { Id } from '../convex/_generated/dataModel';

const START = Date.UTC(2026, 9, 23, 18);
const HOUR = 3_600_000;

async function database(context: TestContext) {
  delete process.env.GAUTE_SHARING_PAUSED;
  context.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: START });
  const t = convexTest(schema, {
    '../convex/_generated/server.js': () => import('../convex/_generated/server.js'),
    '../convex/social.ts': () => import('../convex/social'),
    '../convex/people.ts': () => import('../convex/people'),
  });
  const a = await t.run(async (ctx) => {
    for (let index = 0; index < 120; index++)
      await ctx.db.insert('venues', { key: 'oslo:v' + index, name: 'Bar ' + index });
    const id = await ensurePerson(ctx, 'auth-Alice');
    await ctx.db.patch(id, { displayName: 'Alice Example' });
    return id;
  });
  const as = <T>(fn: (model: SocialModel) => Promise<T>) =>
    t.run(async (ctx) => fn(new SocialModel(ctx, (await ctx.db.get(a))!)));
  const checkIn = (index: number, overrides: Partial<CheckInInput> = {}) =>
    as(async (model) =>
      model.checkIn({
        operationId: crypto.randomUUID(),
        venueId: 'oslo:v' + index,
        occurredAt: Date.now(),
        timeZone: 'Europe/Oslo',
        audience: 'friends',
        privacyRevision: (await model.ghostStatus()).privacyRevision,
        ...overrides,
      }),
    );
  const mine = () => t.run((ctx) => ownAchievements(ctx, a));
  const tick = (ms: number) => context.mock.timers.tick(ms);
  return { t, a, as, checkIn, mine, tick };
}

test('a night with three or more different bars sets a record that later nights must beat', async (context) => {
  const { checkIn, mine, tick } = await database(context);
  await checkIn(0);
  await checkIn(1);
  await checkIn(1);
  assert.deepEqual(await mine(), [], 'two bars is not a record');
  await checkIn(2, { audience: 'private' });
  let records = (await mine()).filter((row) => row.kind === 'night-record');
  assert.equal(records.length, 1);
  assert.equal(records[0].value, 3);
  assert.equal(records[0].shared, false, 'records are private by default');
  await checkIn(3);
  records = (await mine()).filter((row) => row.kind === 'night-record');
  assert.equal(records.length, 1, 'one record per night');
  assert.equal(records[0].value, 4);

  tick(24 * HOUR);
  for (const index of [10, 11, 12, 13]) await checkIn(index);
  assert.equal(
    (await mine()).filter((row) => row.kind === 'night-record').length,
    1,
    'equalling the record is not a new record',
  );
  await checkIn(14);
  assert.deepEqual(
    (await mine()).filter((row) => row.kind === 'night-record').map((row) => row.value),
    [5, 4],
  );
});

test('removing a visit withdraws a record and its public link', async (context) => {
  const { t, a, as, checkIn, mine } = await database(context);
  const ids: (Id<'visits'> | null)[] = [];
  for (const index of [0, 1, 2]) ids.push(await checkIn(index));
  const [record] = await mine();
  const { token } = await t.run(async (ctx) =>
    shareAchievement(ctx, (await ctx.db.get(a))!, record.id, false),
  );
  assert.ok(await t.run((ctx) => publicRecord(ctx, token)));
  await as((model) => model.withdrawVisit(ids[2]!, true));
  assert.deepEqual(await mine(), []);
  assert.equal(await t.run((ctx) => publicRecord(ctx, token)), null);
});

test('distinct-place milestones follow personal places', async (context) => {
  const { checkIn, mine, tick } = await database(context);
  for (let index = 0; index < MILESTONES[0]; index++) {
    await checkIn(index);
    tick(25 * HOUR);
  }
  assert.deepEqual(
    (await mine()).filter((row) => row.kind === 'milestone').map((row) => row.value),
    [10],
  );
});

test('a public record shows only safe fields and hides venues while the evening is live', async (context) => {
  const { t, a, checkIn, mine, tick } = await database(context);
  for (const index of [0, 1, 2]) await checkIn(index);
  await checkIn(3, { audience: 'private' });
  const [record] = await mine();
  const share = (showVenues: boolean) =>
    t.run(async (ctx) => shareAchievement(ctx, (await ctx.db.get(a))!, record.id, showVenues));
  const read = (token: string) => t.run((ctx) => publicRecord(ctx, token));

  const hidden = await share(false);
  const page = await read(hidden.token);
  assert.deepEqual(page, {
    firstName: 'Alice',
    kind: 'night-record',
    value: 4,
    date: page!.date,
    live: true,
    venues: [],
  });
  assert.equal(await read(hidden.token.replace(/.$/, '0')), null);
  assert.equal(await read('not-a-token'), null);

  const named = await share(true);
  assert.equal(await read(hidden.token), null, 'sharing again replaces the earlier link');
  assert.deepEqual((await read(named.token))!.venues, [], 'never venue names while live');
  tick(24 * HOUR);
  assert.deepEqual(
    (await read(named.token))!.venues,
    ['Bar 0', 'Bar 1', 'Bar 2'],
    'private stops stay private',
  );
  assert.equal((await mine())[0].showVenues, true);

  process.env.GAUTE_SHARING_PAUSED = '1';
  assert.equal(await read(named.token), null);
  delete process.env.GAUTE_SHARING_PAUSED;

  await t.run(async (ctx) => revokeAchievementShares(ctx, (await ctx.db.get(a))!, record.id));
  assert.equal(await read(named.token), null);
  assert.equal((await mine())[0].shared, false);

  const again = await share(false);
  await t.run((ctx) => ctx.db.patch(a, { deletedAt: Date.now() }));
  assert.equal(await read(again.token), null, 'deletion ends every public page');
});

test('another person cannot share my record', async (context) => {
  const { t, checkIn, mine } = await database(context);
  for (const index of [0, 1, 2]) await checkIn(index);
  const [record] = await mine();
  const other = await t.run(async (ctx) => {
    const id = await ensurePerson(ctx, 'auth-Bob');
    await ctx.db.patch(id, { displayName: 'Bob' });
    return id as Id<'people'>;
  });
  await assert.rejects(
    t.run(async (ctx) => shareAchievement(ctx, (await ctx.db.get(other))!, record.id, false)),
    /unavailable/,
  );
});

test('history from before records existed sets the first record threshold', async (context) => {
  const { t, a, checkIn, mine, tick } = await database(context);
  for (const index of [0, 1, 2, 3]) await checkIn(index);
  // Simulate history recorded before achievements existed.
  await t.run(async (ctx) => {
    for (const row of await ctx.db.query('achievements').collect()) await ctx.db.delete(row._id);
  });
  tick(24 * HOUR);
  for (const index of [10, 11, 12]) await checkIn(index);
  assert.deepEqual(await mine(), [], 'three bars does not beat an earlier night of four');
  await checkIn(13);
  assert.deepEqual(await mine(), [], 'equalling it is not a record either');
  await checkIn(14);
  assert.deepEqual(
    (await mine()).map((row) => row.value),
    [5],
  );
  void a;
});
