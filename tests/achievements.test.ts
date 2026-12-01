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

test('Stop sharing ends the current link however many times the record was shared', async (context) => {
  const { t, a, checkIn, mine } = await database(context);
  for (const index of [0, 1, 2]) await checkIn(index);
  const [record] = await mine();
  const share = () =>
    t.run(async (ctx) => shareAchievement(ctx, (await ctx.db.get(a))!, record.id, false));
  const tokens: string[] = [];
  for (let index = 0; index < 22; index++) tokens.push((await share()).token);
  assert.equal((await mine())[0].shared, true);
  for (const token of tokens.slice(0, -1))
    assert.equal(await t.run((ctx) => publicRecord(ctx, token)), null, 'a new link ends the old');
  await t.run(async (ctx) => revokeAchievementShares(ctx, (await ctx.db.get(a))!, record.id));
  assert.equal(await t.run((ctx) => publicRecord(ctx, tokens.at(-1)!)), null);
  assert.equal((await mine())[0].shared, false);
});

test('when the best night loses bars, the next best night becomes the record', async (context) => {
  const { as, checkIn, mine, tick } = await database(context);
  const best: (Id<'visits'> | null)[] = [];
  for (const index of [0, 1, 2, 3, 4, 5]) best.push(await checkIn(index));
  tick(24 * HOUR);
  for (const index of [10, 11, 12, 13, 14]) await checkIn(index);
  const records = () =>
    mine().then((rows) =>
      rows.filter((row) => row.kind === 'night-record').map((row) => row.value),
    );
  assert.deepEqual(await records(), [6], 'five bars does not beat six');
  for (const id of best.slice(0, 4)) await as((model) => model.withdrawVisit(id!, true));
  assert.deepEqual(await records(), [5], 'the later five-bar night is the record now');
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
    city: null,
    venues: [],
  });
  assert.equal(await read(hidden.token.replace(/.$/, (last) => (last === '0' ? '1' : '0'))), null);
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

test('the first evening in each city is an achievement, and the city stays hidden while live', async (context) => {
  const { t, a, as, checkIn, mine, tick } = await database(context);
  await t.run(async (ctx) => {
    await ctx.db.insert('venues', { key: 'oslo-a', name: 'Oslo A', city: 'oslo' });
    await ctx.db.insert('venues', { key: 'bergen-a', name: 'Bergen A', city: 'bergen' });
    await ctx.db.insert('venues', { key: 'bergen-b', name: 'Bergen B', city: 'bergen' });
  });
  const cities = async () =>
    (await mine())
      .filter((row) => row.kind === 'first-city')
      .map((row) => [row.city, row.value])
      .sort();
  await checkIn(0);
  assert.deepEqual(await cities(), [], 'a venue the index cannot place does not count');
  await checkIn(0, { venueId: 'oslo-a' });
  assert.deepEqual(await cities(), [['oslo', 1]], 'the first city counts too');

  tick(48 * HOUR);
  const bergen = await checkIn(0, { venueId: 'bergen-a' });
  await checkIn(0, { venueId: 'bergen-b' });
  assert.deepEqual(await cities(), [
    ['bergen', 2],
    ['oslo', 1],
  ]);
  const row = (await mine()).find((candidate) => candidate.city === 'bergen')!;
  const { token } = await t.run(async (ctx) =>
    shareAchievement(ctx, (await ctx.db.get(a))!, row.id, true),
  );
  const read = () => t.run((ctx) => publicRecord(ctx, token));
  assert.equal((await read())!.city, null, 'a live evening does not reveal the city');
  assert.equal((await read())!.live, true);
  tick(24 * HOUR);
  assert.equal((await read())!.city, 'bergen');
  assert.deepEqual((await read())!.venues, [], 'only night records list venues');

  // Removing the first Bergen visit moves the date to the next one and keeps the link.
  await as((model) => model.withdrawVisit(bergen!, true));
  assert.ok(await read());
  assert.deepEqual(await cities(), [
    ['bergen', 2],
    ['oslo', 1],
  ]);
  const visits = await t.run((ctx) =>
    ctx.db
      .query('personalPlaces')
      .withIndex('ownerLast', (q) => q.eq('ownerId', a))
      .collect(),
  );
  assert.deepEqual(
    visits.map((place) => place.city ?? null).sort(),
    ['bergen', null, 'oslo'],
    'places learn their city once',
  );
});

test('withdrawing the last visit in a city removes that achievement and its link', async (context) => {
  const { t, a, as, checkIn, mine } = await database(context);
  await t.run((ctx) => ctx.db.insert('venues', { key: 'voss-a', name: 'Voss A', city: 'voss' }));
  const id = await checkIn(0, { venueId: 'voss-a' });
  const [row] = await mine();
  assert.equal(row.kind, 'first-city');
  const { token } = await t.run(async (ctx) =>
    shareAchievement(ctx, (await ctx.db.get(a))!, row.id, false),
  );
  await as((model) => model.withdrawVisit(id!, true));
  assert.deepEqual(await mine(), []);
  assert.equal(await t.run((ctx) => publicRecord(ctx, token)), null);
});

async function publishRoutes(
  t: Awaited<ReturnType<typeof database>>['t'],
  routes: { venues: number[]; contributors: number }[],
) {
  await t.run(async (ctx) => {
    const buildId = await ctx.db.insert('communityBuilds', {
      epoch: 1,
      startedAt: START,
      coveredFrom: 0,
      coveredUntil: START,
      cursor: null,
      state: 'published',
    });
    await ctx.db.insert('communityState', { key: 'all-time', epoch: 1, publishedBuild: buildId });
    for (const route of routes) {
      const venueIds = route.venues.map((index) => 'oslo:v' + index);
      await ctx.db.insert('communityRoutes', {
        buildId,
        routeKey: venueIds.join('>'),
        venueIds,
        contributors: route.contributors,
      });
    }
  });
}

test('walking a popular route completes it once; routes under the threshold do not count', async (context) => {
  const { t, checkIn, mine, tick } = await database(context);
  await publishRoutes(t, [
    { venues: [1, 2], contributors: 9 },
    { venues: [1, 2, 3], contributors: 5 },
    { venues: [4, 5], contributors: 4 },
  ]);
  const routes = async () =>
    (await mine()).filter((row) => row.kind === 'route-completed').map((row) => row.value);
  await checkIn(4);
  await checkIn(5);
  assert.deepEqual(await routes(), [], 'four contributors is not a popular route');
  await checkIn(1);
  await checkIn(2);
  assert.deepEqual(await routes(), [2]);
  await checkIn(3);
  assert.deepEqual(await routes(), [3], 'a night earns only its longest route');

  tick(24 * HOUR);
  for (const index of [1, 2, 3]) await checkIn(index);
  assert.deepEqual(await routes(), [3], 'a route counts once, on the first night');
});

test('a withdrawn stop removes a completed route; its page names only the route', async (context) => {
  const { t, a, as, checkIn, mine, tick } = await database(context);
  await publishRoutes(t, [{ venues: [1, 2], contributors: 6 }]);
  await checkIn(7);
  const first = await checkIn(1);
  await checkIn(2);
  const [route] = (await mine()).filter((row) => row.kind === 'route-completed');
  const { token } = await t.run(async (ctx) =>
    shareAchievement(ctx, (await ctx.db.get(a))!, route.id, true),
  );
  const live = await t.run((ctx) => publicRecord(ctx, token));
  assert.equal(live?.kind, 'route-completed');
  assert.deepEqual(live?.venues, [], 'no stops while the evening is live');
  tick(24 * HOUR);
  assert.deepEqual((await t.run((ctx) => publicRecord(ctx, token)))?.venues, ['Bar 1', 'Bar 2']);

  await as((model) => model.withdrawVisit(first!, true));
  assert.deepEqual(
    (await mine()).filter((row) => row.kind === 'route-completed'),
    [],
  );
  assert.equal(await t.run((ctx) => publicRecord(ctx, token)), null);
});

test('a route page never names stops that were private or withdrawn', async (context) => {
  const { t, a, as, checkIn, mine, tick } = await database(context);
  await publishRoutes(t, [
    { venues: [1, 2], contributors: 6 },
    { venues: [3, 4], contributors: 6 },
  ]);
  const share = async (index: number) => {
    const route = (await mine()).filter((row) => row.kind === 'route-completed')[index];
    return (
      await t.run(async (ctx) => shareAchievement(ctx, (await ctx.db.get(a))!, route.id, true))
    ).token;
  };
  await checkIn(1, { audience: 'private' });
  await checkIn(2);
  const privateStop = await share(0);
  tick(24 * HOUR);
  await checkIn(3);
  const withdrawn = await checkIn(4);
  const shared = await share(0);
  tick(24 * HOUR);
  assert.deepEqual(
    (await t.run((ctx) => publicRecord(ctx, privateStop)))?.venues,
    [],
    'a private stop hides the whole route',
  );
  assert.deepEqual((await t.run((ctx) => publicRecord(ctx, shared)))?.venues, ['Bar 3', 'Bar 4']);
  await as((model) => model.withdrawVisit(withdrawn!, false));
  assert.deepEqual(
    (await t.run((ctx) => publicRecord(ctx, shared)))?.venues,
    [],
    'withdrawing a stop from friends hides the route on the page',
  );
});
