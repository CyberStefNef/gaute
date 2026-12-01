import test from 'node:test';
import { CALENDAR_ENV } from './test-env';
import assert from 'node:assert/strict';
import { database } from './convex-fixture';
import {
  ensurePerson,
  grantPersonAccess,
  selectPerson,
  findPerson,
} from '../convex/personIdentity';
import { IdentityModel, restorePersonGroups } from '../convex/identityModel';
import { mergePreview, startMerge, advanceMerge, mergedOperation } from '../convex/identityMerge';
import { SocialModel } from '../convex/socialModel';
import { socialPair } from '../convex/socialPolicy';
import { writePrivateSync, readPrivateSync } from '../convex/privateSync';
import type { PrivateSyncState } from '../src/lib/private-sync-state';

const prior = { ...process.env };
Object.assign(process.env, CALENDAR_ENV);
process.env.GAUTE_PRIVATE_DATA_KEYS = JSON.stringify({
  active: 'merge',
  keys: { merge: Buffer.alloc(32, 29).toString('base64') },
});
test.after(() => {
  for (const key of [...Object.keys(CALENDAR_ENV), 'GAUTE_PRIVATE_DATA_KEYS']) {
    if (prior[key] === undefined) delete process.env[key];
    else process.env[key] = prior[key];
  }
});
async function fixture() {
  const f = database();
  const [source, target, other] = await f.t.run(async (ctx) => {
    const ids = [];
    for (const user of ['source', 'target', 'other']) {
      const id = await ensurePerson(ctx, user, `${user}-session`);
      await selectPerson(ctx, user, `${user}-session`, id);
      await ctx.db.patch(id, { displayName: user });
      ids.push(id);
    }
    await grantPersonAccess(ctx, 'target', ids[0]);
    return ids;
  });
  const actor = { userId: 'target', sessionId: 'target-session' },
    revoked: string[] = [];
  const preview = () => f.t.run((ctx) => mergePreview(ctx, actor, source));
  const start = (hash: string, operationId = 'merge-test-operation-one') =>
    f.t.run((ctx) => startMerge(ctx, actor, { sourceId: source, previewHash: hash, operationId }));
  return {
    ...f,
    source,
    target,
    other,
    actor,
    preview,
    start,
    revoked,
    step: (id: any) =>
      f.t.run(async (ctx) =>
        advanceMerge(ctx, (await ctx.db.get(id)) as any, {
          list: async (user) => ({
            page: [{ _id: `${user}-session` }],
            isDone: true,
            continueCursor: '',
          }),
          revoke: async (session) => {
            revoked.push(session);
          },
        }),
      ),
  };
}
const cloud = (note: string): PrivateSyncState => ({
  version: 1,
  favorites: ['shared-place', note.startsWith('Source') ? 'source-place' : 'target-place'],
  plan: [
    {
      id: 'same-private-stop',
      venueId: 'v',
      venue: 'Place',
      beer: '',
      kind: 'bar',
      price: 0,
      ml: 0,
      note,
      condition: '',
      done: false,
      addedAt: '2026-10-23',
    },
  ],
  settings: { appearance: 'system', language: 'en', city: 'oslo', showRestrictedVenues: false },
  audience: 'friends',
});
test('merge requires both owners, rejects a stale preview and retains usable source capabilities if preflight/encryption fails', async () => {
  const f = await fixture(),
    group = await f.queue.create('Source');
  await f.t.run((ctx) =>
    new IdentityModel(ctx, { userId: 'source', sessionId: 'source-session' }).saveGroups([
      { token: group.token, memberToken: group.memberToken, adminToken: group.adminToken },
    ]),
  );
  await assert.rejects(
    f.t.run((ctx) => mergePreview(ctx, { userId: 'other', sessionId: 'other-session' }, f.source)),
    /separately authorized/,
  );
  const before = await f.preview();
  await f.t.run((ctx) => ctx.db.patch(f.source, { privacyRevision: 1 }));
  await assert.rejects(f.start(before.hash), /changed/);
  const next = await f.preview(),
    keys = process.env.GAUTE_PRIVATE_DATA_KEYS;
  process.env.GAUTE_PRIVATE_DATA_KEYS = '';
  await assert.rejects(f.start(next.hash), /could not be opened/);
  process.env.GAUTE_PRIVATE_DATA_KEYS = keys;
  assert.equal((await f.t.run((ctx) => ctx.db.get(f.source)))?.mergingAt, undefined);
  assert.equal(
    (await f.queue.get(group.token, { memberToken: group.memberToken })).metadata.members[0].name,
    'Source',
  );
  assert.deepEqual(await f.t.run((ctx) => ctx.db.query('identityMerges').collect()), []);
});
test('durable merge resumes batches, deduplicates visits, preserves both group roles, restricts history and retains encrypted calendar bindings', async () => {
  const f = await fixture(),
    group = await f.queue.create('Source admin'),
    peer = await f.queue.member(group.token, { name: 'Target member' });
  await f.seedVenue('v', 'Place');
  await f.t.run(async (ctx) => {
    await new IdentityModel(ctx, { userId: 'source', sessionId: 'source-session' }).saveGroups([
      { token: group.token, memberToken: group.memberToken, adminToken: group.adminToken },
    ]);
    await new IdentityModel(ctx, f.actor).saveGroups([
      { token: group.token, memberToken: peer.memberToken },
    ]);
    await writePrivateSync(
      ctx,
      f.source,
      'source-cloud-before-merge',
      0,
      cloud('Source private note'),
    );
    await writePrivateSync(
      ctx,
      f.target,
      'target-cloud-before-merge',
      0,
      cloud('Target private note'),
    );
    const pair = socialPair(f.source, f.other),
      left = pair.split(':')[0] as typeof f.source;
    await ctx.db.insert('friendships', {
      pair,
      left,
      right: left === f.source ? f.other : f.source,
      leftCutoff: 0,
      rightCutoff: 0,
      state: 'accepted',
      acceptedAt: 1,
      updatedAt: 1,
    });
    await ctx.db.insert('personBlocks', { ownerId: f.source, otherId: f.other, createdAt: 1 });
    await ctx.db.insert('personBlocks', { ownerId: f.other, otherId: f.source, createdAt: 1 });
    const occurredAt = Date.now() - 60_000;
    for (let i = 0; i < 61; i++) {
      const operationId = `source-visit-${i}`,
        person = (await ctx.db.get(f.source))!;
      await new SocialModel(ctx, person).checkIn({
        operationId,
        venueId: 'v',
        occurredAt: occurredAt + i,
        timeZone: 'Europe/Oslo',
        audience: 'private',
        privacyRevision: 0,
      });
    }
    await new SocialModel(ctx, (await ctx.db.get(f.target))!).checkIn({
      operationId: 'source-visit-0',
      venueId: 'v',
      occurredAt,
      timeZone: 'Europe/Oslo',
      audience: 'private',
      privacyRevision: 0,
    });
    await new SocialModel(ctx, (await ctx.db.get(f.source))!).setGhost(
      'indefinite',
      'Europe/Oslo',
      0,
    );
    // Cheers on and by both people, each with the owner's Inbox entry.
    for (const [ownerId, cheererId, nightStartsAt] of [
      [f.target, f.other, 1],
      [f.other, f.source, 2],
      [f.source, f.other, 3],
      [f.other, f.target, 4],
    ] as const) {
      await ctx.db.insert('eveningCheers', { ownerId, cheererId, nightStartsAt, createdAt: 1 });
      await ctx.db.insert('eveningCheerAlerts', { ownerId, nightStartsAt });
      await ctx.db.insert('socialInbox', {
        recipientId: ownerId,
        actorId: cheererId,
        kind: 'cheer',
        sourceKey: `cheer:${nightStartsAt}`,
        createdAt: 1,
      });
    }
    for (const ownerId of [f.source, f.target])
      await ctx.db.insert('calendarConnections', {
        ownerId,
        provider: 'google',
        calendarId: `calendar-${ownerId}`,
        credential: 'opaque-test-envelope',
        state: 'connected',
        generation: 1,
        createdAt: 1,
        updatedAt: 1,
      });
  });
  const preview = await f.preview(),
    id = await f.start(preview.hash);
  assert.equal(await f.start(preview.hash), id);
  await assert.rejects(f.queue.get(group.token, { memberToken: group.memberToken }));
  for (let i = 0; i < 250; i++) {
    const job = await f.t.run((ctx) => ctx.db.get(id));
    if (job?.state === 'complete') break;
    await f.step(id);
  }
  const job = await f.t.run((ctx) => ctx.db.get(id));
  assert.equal(job?.state, 'complete');
  const visits = await f.t.run((ctx) => ctx.db.query('visits').collect());
  assert.equal(visits.length, 61);
  assert.ok(
    visits.every(
      (row) =>
        row.ownerId === f.target && row.audience === 'private' && row.withdrawnAt !== undefined,
    ),
  );
  assert.equal((await f.t.run((ctx) => ctx.db.query('personalPlaces').first()))?.visits, 61);
  const policies = await f.t.run((ctx) => ctx.db.query('socialPolicies').collect());
  assert.equal(policies.length, 1);
  assert.equal(policies[0].ghost, 'indefinite');
  assert.equal((await f.t.run((ctx) => ctx.db.get(f.source)))?.mergedInto, f.target);
  assert.equal((await f.t.run((ctx) => ctx.db.get(f.target)))?.mergingAt, undefined);
  const blocks = await f.t.run((ctx) => ctx.db.query('personBlocks').collect());
  assert.equal(blocks.length, 2);
  assert.ok(blocks.every((row) => row.ownerId !== f.source && row.otherId !== f.source));
  assert.equal((await f.t.run((ctx) => ctx.db.query('friendships').first()))?.state, 'removed');
  const restored = await f.t.run(async (ctx) =>
    restorePersonGroups(ctx, (await ctx.db.get(f.target))!),
  );
  assert.equal(restored.length, 2);
  assert.ok(restored.some((row) => row.adminToken));
  assert.ok(
    restored.every((row) => ![group.memberToken, peer.memberToken].includes(row.memberToken)),
  );
  const replayOperation = await mergedOperation(f.source, 'source-visit-1');
  const originalVisit = visits.find((row) => row.operationId === replayOperation)!;
  assert.ok(originalVisit);
  const replay = {
    operationId: replayOperation,
    venueId: 'v',
    occurredAt: originalVisit.occurredAt,
    timeZone: 'Europe/Oslo',
    audience: 'private' as const,
    privacyRevision: 0,
  };
  const replayed = await f.t.run(async (ctx) =>
    new SocialModel(ctx, (await ctx.db.get(f.target))!).checkIn(replay),
  );
  assert.ok(replayed);
  assert.equal((await f.t.run((ctx) => ctx.db.query('visits').collect())).length, 61);
  const privateState = await f.t.run((ctx) => readPrivateSync(ctx, f.target));
  assert.equal(privateState.data?.plan.length, 2);
  assert.deepEqual(privateState.data?.favorites, ['shared-place', 'source-place', 'target-place']);
  assert.equal(privateState.data?.audience, 'private');
  const connections = await f.t.run((ctx) => ctx.db.query('calendarConnections').collect());
  assert.ok(connections.every((row) => row.ownerId === f.target));
  assert.equal(
    connections.find((row) => row.calendarId === `calendar-${f.source}`)?.credentialOwnerId,
    f.source,
  );
  assert.deepEqual(
    await f.t.run((ctx) => ctx.db.query('eveningCheers').collect()),
    [],
    'a merge drops cheers on and by both people',
  );
  assert.deepEqual(
    (await f.t.run((ctx) => ctx.db.query('eveningCheerAlerts').collect())).map(
      (row) => row.ownerId,
    ),
    [f.other, f.other],
    'only the other person keeps their push markers',
  );
  assert.deepEqual(
    (await f.t.run((ctx) => ctx.db.query('socialInbox').collect())).filter(
      (row) => row.kind === 'cheer',
    ),
    [],
    'no cheer entry outlives its cheer',
  );
  assert.deepEqual(f.revoked, ['source-session']);
  assert.equal((await f.t.run((ctx) => findPerson(ctx, 'source')))?._id, f.target);
});
