import test from 'node:test';
import assert from 'node:assert/strict';
import { database } from './convex-fixture';
import { ensurePerson } from '../convex/personIdentity';
import { SocialModel } from '../convex/socialModel';
import {
  setCommunityConsent,
  startCommunityBuild,
  advanceCommunityBuild,
  readCommunityPage,
  collectCommunityVisit,
} from '../convex/communityModel';
const day = 86400000,
  start = Date.UTC(2026, 7, 1);
const prior = { ...process.env };
for (const name of [
  'GAUTE_SOCIAL_ENABLED',
  'GAUTE_SHARING_ENABLED',
  'GAUTE_COMMUNITY_COLLECTION_ENABLED',
  'GAUTE_COMMUNITY_PUBLISH_ENABLED',
])
  process.env[name] = '1';
process.env.GAUTE_COMMUNITY_COLLECTION_START = new Date(start).toISOString();
test.after(() => {
  for (const key of [
    'GAUTE_SOCIAL_ENABLED',
    'GAUTE_SHARING_ENABLED',
    'GAUTE_COMMUNITY_COLLECTION_ENABLED',
    'GAUTE_COMMUNITY_PUBLISH_ENABLED',
    'GAUTE_COMMUNITY_COLLECTION_START',
  ]) {
    if (prior[key] === undefined) delete process.env[key];
    else process.env[key] = prior[key];
  }
});
async function fixture(t: test.TestContext) {
  let now = start + day;
  t.mock.method(Date, 'now', () => now);
  const f = database();
  await f.seedVenue('v', 'Place');
  await f.seedVenue('sparse', 'Sparse');
  const people = await f.t.run(async (ctx) => {
    const ids = [];
    for (let i = 0; i < 6; i++) {
      const id = await ensurePerson(ctx, `user-${i}`);
      await ctx.db.patch(id, { displayName: `Contributor ${i}` });
      ids.push(id);
    }
    return ids;
  });
  for (const owner of people)
    await f.t.run((ctx) => setCommunityConsent(ctx, owner, true, 'all-time-v1'));
  const visit = (
    owner: (typeof people)[number],
    operationId: string,
    audience: 'friends' | 'group' | 'private' = 'friends',
    venueId = 'v',
  ) =>
    f.t.run(async (ctx) =>
      new SocialModel(ctx, (await ctx.db.get(owner))!).checkIn({
        operationId,
        venueId,
        occurredAt: now,
        timeZone: 'Europe/Oslo',
        audience,
        privacyRevision: (await ctx.db.get(owner))!.privacyRevision,
      }),
    );
  const build = async () => {
    const id = await f.t.run((ctx) => startCommunityBuild(ctx));
    if (id)
      for (let i = 0; i < 20; i++) {
        await f.t.run((ctx) => advanceCommunityBuild(ctx, id));
        if ((await f.t.run((ctx) => ctx.db.get(id)))?.state !== 'collecting') break;
      }
    return id;
  };
  return {
    ...f,
    people,
    visit,
    build,
    time: (value: number) => {
      now = value;
    },
    read: () => f.t.run((ctx) => readCommunityPage(ctx, null)),
  };
}
test('all-time releases deduplicate contributors across months, exclude the last 24 hours and suppress sparse venues without raw identities', async (t) => {
  const f = await fixture(t);
  f.time(start + 2 * day);
  for (const [i, owner] of f.people.slice(0, 5).entries()) {
    await f.visit(owner, `august-${i}`);
    await f.visit(owner, `repeat-${i}`);
  }
  f.time(start + 34 * day);
  for (const [i, owner] of f.people.slice(0, 5).entries()) await f.visit(owner, `september-${i}`);
  for (const [i, owner] of f.people.slice(0, 4).entries())
    await f.visit(owner, `sparse-${i}`, 'friends', 'sparse');
  await f.visit(f.people[5], 'fresh-visit');
  await f.build();
  const result = await f.read();
  assert.deepEqual(result.page, [{ venueId: 'v', label: '5–9 contributing profiles', weight: 1 }]);
  assert.ok(result.coveredUntil! <= Date.now() - day);
  const text = JSON.stringify(result);
  for (const id of f.people) assert.ok(!text.includes(id));
  assert.ok(!text.includes('visitId'));
  assert.ok(!text.includes('contributors":'));
});
test('no contribution before consent, no private/group/Ghost contribution, and no automatic backfill on re-enabling', async (t) => {
  const f = await fixture(t);
  f.time(start + 2 * day);
  await f.t.run((ctx) => setCommunityConsent(ctx, f.people[0], false, 'all-time-v1'));
  const before = await f.visit(f.people[0], 'before-consent');
  f.time(start + 3 * day);
  await f.t.run((ctx) => setCommunityConsent(ctx, f.people[0], true, 'all-time-v1'));
  f.time(start + 3 * day);
  await f.visit(f.people[1], 'private-visit', 'private');
  await f.t.run((ctx) =>
    ctx.db.insert('hiddenPeriods', { ownerId: f.people[2], startsAt: 0, endsAt: Date.now() + day }),
  );
  await f.visit(f.people[2], 'ghost-visit', 'private');
  await f.t.run(async (ctx) => {
    const v = (await ctx.db.get(before!))!;
    await collectCommunityVisit(ctx, v);
  });
  // An old visit at the exact prior consent time is still older than the new grant.
  const rows = await f.t.run((ctx) => ctx.db.query('communityLedger').collect());
  assert.equal(rows.length, 0);
});
test('Ghost, opt-out and deletion fencing immediately withhold a published release; stale builds cannot restore it', async (t) => {
  const f = await fixture(t);
  f.time(start + 2 * day);
  for (const [i, owner] of f.people.slice(0, 5).entries()) await f.visit(owner, `eligible-${i}`);
  f.time(start + 5 * day);
  await f.build();
  assert.equal((await f.read()).page.length, 1);
  await f.t.run(async (ctx) =>
    new SocialModel(ctx, (await ctx.db.get(f.people[0]))!).restrictVisit('eligible-0', true),
  );
  assert.equal((await f.read()).page.length, 0);
  await f.build();
  assert.equal((await f.read()).page.length, 0);
  await f.t.run((ctx) => setCommunityConsent(ctx, f.people[1], false, 'all-time-v1'));
  const build = await f.t.run((ctx) => startCommunityBuild(ctx));
  assert.ok(build);
  await f.t.run((ctx) => setCommunityConsent(ctx, f.people[2], false, 'all-time-v1'));
  await f.t.run((ctx) => advanceCommunityBuild(ctx, build!));
  assert.equal((await f.t.run((ctx) => ctx.db.get(build!)))?.state, 'retired');
  assert.equal((await f.read()).page.length, 0);
});

test('the durable maintenance fence blocks community reads even without the environment fence', async (t) => {
  const f = await fixture(t);
  await f.t.run((ctx) =>
    ctx.db.insert('dataMaintenance', {
      key: 'social',
      active: true,
      startedAt: Date.now(),
      fenceId: 'durable-fence',
    }),
  );
  await assert.rejects(f.read(), /restoration is in progress/);
});

test('correcting a contributed visit into a hidden period immediately fences the old aggregate release', async (t) => {
  const f = await fixture(t);
  const visits = await Promise.all(f.people.map((owner) => f.visit(owner, `source-${owner}`)));
  f.time(start + 4 * day);
  await f.build();
  assert.equal((await f.read()).page.length, 1);
  const visit = (await f.t.run((ctx) => ctx.db.get(visits[0]!)))!;
  const correctedAt = start + 2 * day;
  await f.t.run((ctx) =>
    ctx.db.insert('hiddenPeriods', {
      ownerId: visit.ownerId,
      startsAt: correctedAt - 1,
      endsAt: correctedAt + 1,
    }),
  );
  await f.t.run(async (ctx) =>
    new SocialModel(ctx, (await ctx.db.get(visit.ownerId))!).correctVisit({
      operationId: 'aggregate-correction',
      visitId: visit._id,
      expectedVenueId: visit.venueId,
      expectedOccurredAt: visit.occurredAt,
      venueId: 'sparse',
      occurredAt: correctedAt,
    }),
  );
  assert.deepEqual((await f.read()).page, []);
  await f.build();
  const release = await f.read();
  assert.equal(
    release.page.some((point) => point.venueId === 'sparse'),
    false,
  );
});
