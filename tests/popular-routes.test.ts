import test from 'node:test';
import assert from 'node:assert/strict';
import { database } from './convex-fixture';
import { ensurePerson } from '../convex/personIdentity';
import { SocialModel } from '../convex/socialModel';
import {
  advanceCommunityBuild,
  readPopularRoutes,
  setCommunityConsent,
  startCommunityBuild,
} from '../convex/communityModel';

const day = 86_400_000,
  hour = 3_600_000,
  start = Date.UTC(2026, 7, 1);
const prior = process.env.GAUTE_COMMUNITY_COLLECTION_START;
process.env.GAUTE_COMMUNITY_COLLECTION_START = new Date(start).toISOString();
test.after(() => {
  if (prior === undefined) delete process.env.GAUTE_COMMUNITY_COLLECTION_START;
  else process.env.GAUTE_COMMUNITY_COLLECTION_START = prior;
});

async function fixture(t: test.TestContext) {
  let now = start + day;
  t.mock.method(Date, 'now', () => now);
  const f = database();
  for (const [key, name] of [
    ['a', 'Tilt'],
    ['b', 'Pigalle'],
    ['c', 'Kontoret'],
  ] as const)
    await f.seedVenue(key, name);
  const people = await f.t.run(async (ctx) => {
    const ids = [];
    for (let i = 0; i < 6; i++) {
      const id = await ensurePerson(ctx, `route-user-${i}`);
      await ctx.db.patch(id, { displayName: `Contributor ${i}` });
      ids.push(id);
    }
    return ids;
  });
  for (const owner of people)
    await f.t.run((ctx) => setCommunityConsent(ctx, owner, true, 'all-time-v1'));
  const visit = (
    owner: (typeof people)[number],
    venueId: string,
    at: number,
    audience: 'friends' | 'private' = 'friends',
  ) => {
    now = at;
    return f.t.run(async (ctx) =>
      new SocialModel(ctx, (await ctx.db.get(owner))!).checkIn({
        operationId: crypto.randomUUID(),
        venueId,
        occurredAt: at,
        timeZone: 'Europe/Oslo',
        audience,
        privacyRevision: (await ctx.db.get(owner))!.privacyRevision,
      }),
    );
  };
  const evening = async (
    owner: (typeof people)[number],
    venues: string[],
    at: number,
    audience: ('friends' | 'private')[] = [],
  ) => {
    const ids = [];
    for (const [index, venue] of venues.entries())
      ids.push(await visit(owner, venue, at + index * hour, audience[index] ?? 'friends'));
    return ids;
  };
  const publish = async (at: number) => {
    now = at;
    const id = await f.t.run((ctx) => startCommunityBuild(ctx));
    if (id)
      for (let i = 0; i < 40; i++) {
        await f.t.run((ctx) => advanceCommunityBuild(ctx, id));
        if ((await f.t.run((ctx) => ctx.db.get(id)))?.state !== 'collecting') break;
      }
  };
  const read = (city = 'oslo') => f.t.run((ctx) => readPopularRoutes(ctx, city));
  return { ...f, people, evening, publish, read };
}

test('a route is published once five contributors shared it, without identities', async (t) => {
  const f = await fixture(t);
  const evening = start + 2 * day + 18 * hour;
  for (const owner of f.people.slice(0, 4)) await f.evening(owner, ['a', 'b', 'c'], evening);
  await f.evening(f.people[4], ['a', 'b'], evening);
  await f.evening(f.people[5], ['b', 'c'], evening);
  await f.publish(start + 5 * day);
  const routes = (await f.read()).sort((a, b) => a.routeKey.localeCompare(b.routeKey));
  assert.deepEqual(
    routes.map((route) => [route.routeKey, route.label]),
    [
      ['a>b', '5–9 contributing profiles'],
      ['b>c', '5–9 contributing profiles'],
    ],
  );
  assert.deepEqual(routes[0].venueNames, ['Tilt', 'Pigalle']);
  assert.doesNotMatch(JSON.stringify(routes), /Contributor|people|ownerId/);
  assert.deepEqual(await f.read('bergen'), [], 'routes are listed by city');
});

test('a retired venue ID counts as its current venue, and a longer route hides its parts', async (t) => {
  const f = await fixture(t);
  await f.seedVenue('d', 'Kontoret (old)');
  const evening = start + 2 * day + 18 * hour;
  for (const owner of f.people.slice(0, 3)) await f.evening(owner, ['a', 'b', 'c'], evening);
  for (const owner of f.people.slice(3, 5)) await f.evening(owner, ['a', 'b', 'd'], evening);
  // The catalogue later retires d in favour of c, after those check-ins.
  await f.t.run(async (ctx) => {
    const old = await ctx.db
      .query('venues')
      .withIndex('key', (q) => q.eq('key', 'd'))
      .unique();
    await ctx.db.patch(old!._id, { canonicalKey: 'c' });
  });
  await f.publish(start + 5 * day);
  assert.deepEqual(
    (await f.read()).map((route) => route.routeKey),
    ['a>b>c'],
    'a>b and b>c are inside a>b>c in the same band',
  );
});

test('repeat evenings by one person count once and private stops break a route', async (t) => {
  const f = await fixture(t);
  const evening = start + 2 * day + 18 * hour;
  for (let night = 0; night < 5; night++)
    await f.evening(f.people[0], ['a', 'b'], evening + night * day);
  for (const owner of f.people.slice(1, 5))
    await f.evening(owner, ['a', 'b'], evening, ['private', 'friends']);
  await f.publish(start + 10 * day);
  assert.deepEqual(await f.read(), []);
});

test('withdrawal withholds published routes until the next build', async (t) => {
  const f = await fixture(t);
  const evening = start + 2 * day + 18 * hour;
  const visits: Awaited<ReturnType<typeof f.evening>>[] = [];
  for (const owner of f.people.slice(0, 5))
    visits.push(await f.evening(owner, ['a', 'b'], evening));
  await f.publish(start + 5 * day);
  assert.equal((await f.read()).length, 1);
  await f.t.run(async (ctx) =>
    new SocialModel(ctx, (await ctx.db.get(f.people[0]))!).withdrawVisit(visits[0][1]!, false),
  );
  assert.deepEqual(await f.read(), [], 'the epoch fence withholds the whole release');
  await f.publish(start + 6 * day);
  assert.deepEqual(await f.read(), [], 'four contributors remain');

  process.env.GAUTE_SHARING_PAUSED = '1';
  t.after(() => delete process.env.GAUTE_SHARING_PAUSED);
  assert.deepEqual(await f.read(), []);
});
