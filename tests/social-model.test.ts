import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { convexTest } from 'convex-test';
import { makeFunctionReference } from 'convex/server';
import schema from '../convex/schema';
import { SocialModel, type CheckInInput } from '../convex/socialModel';
import { ensurePerson, findPerson, linkPersonAuth } from '../convex/personIdentity';
import { sharedFriendHistory, maySeeVisit } from '../convex/socialPolicy';
import type { Id } from '../convex/_generated/dataModel';

async function database(context: TestContext) {
  delete process.env.GAUTE_SHARING_PAUSED;
  context.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.UTC(2026, 9, 23, 20) });
  const t = convexTest(schema, {
    '../convex/_generated/server.js': () => import('../convex/_generated/server.js'),
    '../convex/social.ts': () => import('../convex/social'),
    '../convex/people.ts': () => import('../convex/people'),
  });
  const [a, b, c] = await t.run(async (ctx) => {
    await ctx.db.insert('venues', { key: 'oslo:venue', name: 'Catalogue venue' });
    return Promise.all(
      ['Alice', 'Bob', 'Carol'].map(async (displayName) => {
        const id = await ensurePerson(ctx, `auth-${displayName}`);
        await ctx.db.patch(id, { displayName });
        return id;
      }),
    );
  });
  const as = <T>(id: Id<'people'>, fn: (model: SocialModel) => Promise<T>) =>
    t.run(async (ctx) => fn(new SocialModel(ctx, (await ctx.db.get(id))!)));
  const connect = async (source = a, target = b) => {
    const invite = await as(source, (model) => model.createFriendInvite());
    await as(target, (model) => model.acceptFriendInvite(invite.inviteId, invite.token));
    return invite;
  };
  const input = (overrides: Partial<CheckInInput> = {}): CheckInInput => ({
    operationId: crypto.randomUUID(),
    venueId: 'oslo:venue',
    occurredAt: Date.now(),
    timeZone: 'Europe/Oslo',
    audience: 'friends',
    privacyRevision: 0,
    ...overrides,
  });
  const checkIn = (overrides: Partial<CheckInInput> = {}, person = a) =>
    as(person, (model) => model.checkIn(input(overrides)));
  return { t, a, b, c, as, connect, input, checkIn };
}

test('application identity initialization and linking retain ownership without overwriting an existing guest', async (context) => {
  const { t, a, b } = await database(context);
  assert.equal(await t.run((ctx) => ensurePerson(ctx, 'auth-Alice')), a);
  assert.equal(await t.run((ctx) => linkPersonAuth(ctx, 'auth-Alice', 'linked-Alice')), a);
  assert.equal(await t.run((ctx) => linkPersonAuth(ctx, 'auth-Alice', 'linked-Alice')), a);
  assert.equal((await t.run((ctx) => findPerson(ctx, 'linked-Alice')))?._id, a);
  await assert.rejects(
    t.run((ctx) => linkPersonAuth(ctx, 'auth-Alice', 'auth-Bob')),
    /explicit switch or merge/,
  );
  assert.equal((await t.run((ctx) => findPerson(ctx, 'auth-Bob')))?._id, b);
  await t.run((ctx) => ctx.db.patch(a, { deletedAt: Date.now() }));
  await assert.rejects(
    t.run((ctx) => ensurePerson(ctx, 'auth-Alice')),
    /unavailable/,
  );
});

test('an unauthenticated caller cannot publish social activity', async (context) => {
  const { t, input } = await database(context);
  await assert.rejects(
    t.mutation(makeFunctionReference<'mutation'>('social:checkIn'), input()),
    /Unauthenticated/,
  );
});

test('a reusable friend invite connects multiple people independently, is idempotent and revocable', async (context) => {
  const { as, a, b, c, connect } = await database(context);
  const invite = await connect();
  assert.equal((await as(a, (model) => model.friends())).length, 1);
  assert.equal(await as(b, (model) => model.acceptFriendInvite(invite.inviteId, invite.token)), a);
  assert.equal((await as(a, (model) => model.inbox())).length, 1);
  assert.equal(await as(c, (model) => model.acceptFriendInvite(invite.inviteId, invite.token)), a);
  assert.equal((await as(a, (model) => model.friends())).length, 2);
  assert.equal((await as(b, (model) => model.friends())).length, 1);
  assert.equal((await as(c, (model) => model.friends())).length, 1);
  assert.equal((await as(a, (model) => model.inbox())).length, 2);
  await as(c, (model) => model.acceptFriendInvite(invite.inviteId, invite.token));
  assert.equal((await as(a, (model) => model.inbox())).length, 2);
  await as(a, (model) => model.revokeFriendInvite(invite.inviteId));
  await assert.rejects(
    as(b, (model) => model.acceptFriendInvite(invite.inviteId, invite.token)),
    /unavailable/,
  );
  const second = await as(a, (model) => model.createFriendInvite());
  await as(a, (model) => model.revokeFriendInvite(second.inviteId));
  await assert.rejects(
    as(c, (model) => model.acceptFriendInvite(second.inviteId, second.token)),
    /unavailable/,
  );
  await assert.rejects(
    as(b, (model) => model.revokeFriendInvite(second.inviteId)),
    /unavailable/,
  );
});

test('expired and forged invitations grant nothing and scanning alone never claims an invite', async (context) => {
  const { t, as, a, b } = await database(context);
  const invite = await as(a, (model) => model.createFriendInvite());
  assert.equal((await t.run((ctx) => ctx.db.get(invite.inviteId)))?.claimedBy, undefined);
  await assert.rejects(
    as(b, (model) => model.acceptFriendInvite(invite.inviteId, 'forged')),
    /unavailable/,
  );
  context.mock.timers.tick(8 * 86_400_000);
  await assert.rejects(
    as(b, (model) => model.acceptFriendInvite(invite.inviteId, invite.token)),
    /unavailable/,
  );
  assert.equal((await as(a, (model) => model.friends())).length, 0);
});

test('new friendships cannot read past sharing and removing a friend immediately withdraws presence', async (context) => {
  const { t, as, a, b, connect, checkIn } = await database(context);
  const old = (await checkIn())!;
  context.mock.timers.tick(1000);
  await connect();
  assert.equal(await t.run(async (ctx) => maySeeVisit(ctx, b, (await ctx.db.get(old))!)), false);
  assert.deepEqual(await as(b, (model) => model.presence()), []);
  await checkIn();
  assert.equal((await as(b, (model) => model.presence())).length, 1);
  await as(a, (model) => model.removeFriend(b));
  assert.deepEqual(await as(b, (model) => model.presence()), []);
  await connect();
  assert.deepEqual(await as(b, (model) => model.presence()), []);
});

test('block works in either direction, suppresses inbox and does not restore friendship after unblock', async (context) => {
  const { as, a, b, connect, checkIn } = await database(context);
  await connect();
  await checkIn();
  await as(b, (model) => model.setBlock(a, true));
  assert.deepEqual(await as(a, (model) => model.friends()), []);
  assert.deepEqual(await as(a, (model) => model.inbox()), []);
  assert.deepEqual(await as(b, (model) => model.presence()), []);
  const invite = await as(a, (model) => model.createFriendInvite());
  await assert.rejects(
    as(b, (model) => model.acceptFriendInvite(invite.inviteId, invite.token)),
    /unavailable/,
  );
  await as(b, (model) => model.setBlock(a, false));
  assert.deepEqual(await as(b, (model) => model.friends()), []);
});

test('private visits stay private and a new private check-in ends the preceding shared presence', async (context) => {
  const { as, b, connect, checkIn } = await database(context);
  await connect();
  await checkIn();
  assert.equal((await as(b, (model) => model.presence())).length, 1);
  context.mock.timers.tick(1000);
  await checkIn({ audience: 'private' });
  assert.deepEqual(await as(b, (model) => model.presence()), []);
});

test('a history-only private visit keeps what friends and groups already see', async (context) => {
  const { t, a, as, b, connect, checkIn } = await database(context);
  await connect();
  await checkIn();
  const before = (await t.run((ctx) => ctx.db.get(a)))!.liveStatusRevision;
  context.mock.timers.tick(1000);
  // Arriving with a group logs the visit privately; it must not end live status.
  assert.ok(await checkIn({ audience: 'private', historyOnly: true }));
  assert.equal((await as(b, (model) => model.presence())).length, 1);
  assert.equal((await t.run((ctx) => ctx.db.get(a)))!.liveStatusRevision, before);
  await assert.rejects(checkIn({ historyOnly: true }), /Only a private visit/);
});
test('Ghost activation hides earlier sharing and keeps history hidden after manual disablement', async (context) => {
  const { t, as, a, b, connect, checkIn } = await database(context);
  await connect();
  const visitId = (await checkIn())!;
  await as(a, (model) => model.setGhost('tonight', 'Europe/Oslo', 0));
  assert.deepEqual(await as(b, (model) => model.presence()), []);
  assert.ok(await t.run((ctx) => ctx.db.get(visitId)), 'private history remains');
  assert.equal(
    await t.run(async (ctx) => maySeeVisit(ctx, b, (await ctx.db.get(visitId))!)),
    false,
  );
  context.mock.timers.tick(1000);
  await as(a, (model) => model.setGhost('off', 'Asia/Tokyo', 1));
  assert.equal(
    await t.run(async (ctx) => maySeeVisit(ctx, b, (await ctx.db.get(visitId))!)),
    false,
  );
  context.mock.timers.tick(1000);
  await checkIn({ privacyRevision: 2 });
  assert.equal((await as(b, (model) => model.presence())).length, 1);
});

test('night-limited Ghost expires at its frozen 06:00 boundary and never backfills earlier visits', async (context) => {
  const { t, as, a, b, connect, checkIn } = await database(context);
  await connect();
  const visitId = (await checkIn())!;
  const ghost = await as(a, (model) => model.setGhost('tonight', 'Europe/Oslo', 0));
  assert.equal(ghost.until, Date.UTC(2026, 9, 24, 4));
  context.mock.timers.tick(9 * 60 * 60_000);
  assert.equal((await as(a, (model) => model.ghostStatus())).mode, 'off');
  await t.mutation(makeFunctionReference<'mutation'>('social:expire'), {});
  assert.equal((await t.run((ctx) => ctx.db.get(a)))?.privacyRevision, 2);
  assert.equal(
    await t.run(async (ctx) => maySeeVisit(ctx, b, (await ctx.db.get(visitId))!)),
    false,
  );
  assert.deepEqual(await as(b, (model) => model.presence()), []);
});

test('presence, status and night-limited Ghost end at 06:00 without waiting for the recovery timer', async (context) => {
  const { t, as, a, b, checkIn } = await database(context);
  await checkIn();
  await as(a, (model) =>
    model.setIntent({
      operationId: crypto.randomUUID(),
      kind: 'available',
      occurredAt: Date.now(),
      timeZone: 'Europe/Oslo',
      privacyRevision: 0,
      ghostExceptionConfirmed: false,
    }),
  );
  await as(b, (model) => model.setGhost('tonight', 'Europe/Oslo', 0));
  const live = () =>
    t.run(async (ctx) => ({
      presence: (await ctx.db.query('socialPresence').collect()).length,
      intents: (await ctx.db.query('socialIntents').collect()).length,
      ghosts: (await ctx.db.query('socialPolicies').collect()).filter((row) => row.ghost !== 'off')
        .length,
    }));
  context.mock.timers.tick(Date.UTC(2026, 9, 24, 4) - Date.now() - 1);
  await t.finishInProgressScheduledFunctions();
  assert.deepEqual(await live(), { presence: 1, intents: 1, ghosts: 1 });
  context.mock.timers.tick(1);
  await t.finishInProgressScheduledFunctions();
  assert.deepEqual(await live(), { presence: 0, intents: 0, ghosts: 0 });
});

test('indefinite Ghost survives nightly expiry and stale privacy writes are rejected', async (context) => {
  const { t, as, a, checkIn } = await database(context);
  await as(a, (model) => model.setGhost('indefinite', 'Europe/Oslo', 0));
  context.mock.timers.tick(2 * 86_400_000);
  await t.mutation(makeFunctionReference<'mutation'>('social:expire'), {});
  assert.equal((await as(a, (model) => model.ghostStatus())).mode, 'indefinite');
  await assert.rejects(checkIn({ privacyRevision: 0 }), /Privacy changed/);
  await assert.rejects(checkIn({ privacyRevision: 1 }), /privately/);
  await assert.rejects(
    as(a, (model) => model.setGhost('off', 'Europe/Oslo', 0)),
    /Privacy changed/,
  );
  await checkIn({ audience: 'private', privacyRevision: 0 });
});

test('late replay preserves the original night and never creates fresh presence', async (context) => {
  const { as, a, b, connect, checkIn } = await database(context);
  await connect();
  const occurredAt = Date.now();
  context.mock.timers.tick(9 * 60 * 60_000);
  await checkIn({ occurredAt });
  assert.deepEqual(await as(b, (model) => model.presence()), []);
  assert.equal((await as(a, (model) => model.ghostStatus())).timeZone, null);
});

test('a private deletion retains the operation tombstone and cannot be resurrected by replay', async (context) => {
  const { t, as, a, input } = await database(context);
  const request = input({ audience: 'private' });
  const visitId = (await as(a, (model) => model.checkIn(request)))!;
  assert.equal(await as(a, (model) => model.checkIn(request)), visitId);
  await as(a, (model) => model.withdrawVisit(visitId, true));
  assert.equal(await as(a, (model) => model.checkIn(request)), null);
  assert.deepEqual(await t.run((ctx) => ctx.db.query('visits').collect()), []);
  assert.deepEqual(await t.run((ctx) => ctx.db.query('personalPlaces').collect()), []);
  await assert.rejects(
    as(a, (model) => model.checkIn({ ...request, venueId: 'different' })),
    /already used/,
  );
});

test('private place counts deduplicate operation retries and are corrected after deletion', async (context) => {
  const { t, as, a, input, checkIn } = await database(context);
  const request = input({ audience: 'private' });
  const first = (await as(a, (model) => model.checkIn(request)))!;
  await as(a, (model) => model.checkIn(request));
  context.mock.timers.tick(1000);
  const second = (await checkIn({ audience: 'private' }))!;
  assert.equal((await t.run((ctx) => ctx.db.query('personalPlaces').unique()))?.visits, 2);
  await as(a, (model) => model.withdrawVisit(second, true));
  const place = await t.run((ctx) => ctx.db.query('personalPlaces').unique());
  assert.equal(place?.visits, 1);
  assert.equal(place?.lastVisitAt, request.occurredAt);
  await as(a, (model) => model.withdrawVisit(first, true));
  assert.equal(await t.run((ctx) => ctx.db.query('personalPlaces').unique()), null);
});

test('other guests cannot delete visits or acknowledge someone else’s inbox item', async (context) => {
  const { t, as, a, b, connect, checkIn } = await database(context);
  await connect();
  const visit = (await checkIn())!;
  await assert.rejects(
    as(b, (model) => model.withdrawVisit(visit, true)),
    /unavailable/,
  );
  const item = (await t.run((ctx) =>
    ctx.db
      .query('socialInbox')
      .withIndex('recipient', (q) => q.eq('recipientId', a))
      .first(),
  ))!;
  await assert.rejects(
    as(b, (model) => model.readInbox(item._id)),
    /unavailable/,
  );
  await as(a, (model) => model.readInbox(item._id));
  assert.equal((await as(a, (model) => model.inbox()))[0].read, true);
});

test('viewing the inbox reads only the shown updates the viewer received', async (context) => {
  const { as, a, b, connect, checkIn } = await database(context);
  await connect();
  await checkIn();
  const ids = (await as(a, (model) => model.inbox()))
    .filter((item) => !item.read)
    .map((item) => item.id);
  assert.ok(ids.length);
  await as(b, (model) => model.readInboxItems(ids));
  assert.ok((await as(a, (model) => model.inbox())).some((item) => !item.read));
  await as(a, (model) => model.readInboxItems([]));
  assert.ok((await as(a, (model) => model.inbox())).some((item) => !item.read));
  await as(a, (model) => model.readInboxItems(ids));
  assert.ok((await as(a, (model) => model.inbox())).every((item) => item.read));
});

test('offline Ghost retry hides the original night, is idempotent and cannot hide a new night by replay', async (context) => {
  const { t, as, a, b, connect, checkIn } = await database(context);
  await connect();
  const visitId = (await checkIn())!;
  const input = {
    operationId: 'offline-ghost',
    mode: 'tonight' as const,
    occurredAt: Date.now(),
    timeZone: 'Europe/Oslo',
  };
  context.mock.timers.tick(12 * 60 * 60_000);
  const result = await as(a, (model) => model.restrictGhost(input));
  assert.equal(result.mode, 'off');
  assert.equal(result.privacyRevision, 1);
  assert.equal(
    await t.run(async (ctx) => maySeeVisit(ctx, b, (await ctx.db.get(visitId))!)),
    false,
  );
  assert.equal((await as(a, (model) => model.restrictGhost(input))).privacyRevision, 1);
  await checkIn({ privacyRevision: 1 });
  assert.equal((await as(b, (model) => model.presence())).length, 1);
  await as(a, (model) => model.restrictGhost(input));
  assert.equal((await as(b, (model) => model.presence())).length, 1);
  await assert.rejects(
    as(a, (model) => model.restrictGhost({ ...input, mode: 'indefinite' })),
    /already used/,
  );
});

test('a late night restriction cannot shorten indefinite Ghost or lose its active hidden interval', async (context) => {
  const { t, as, a, b, connect } = await database(context);
  await connect();
  const occurredAt = Date.now();
  await as(a, (model) => model.setGhost('indefinite', 'Europe/Oslo', 0));
  context.mock.timers.tick(12 * 60 * 60_000);
  const result = await as(a, (model) =>
    model.restrictGhost({
      operationId: 'late-night',
      mode: 'tonight',
      occurredAt,
      timeZone: 'Europe/Oslo',
    }),
  );
  assert.equal(result.mode, 'indefinite');
  context.mock.timers.tick(1000);
  await as(a, (model) => model.setGhost('off', 'Europe/Oslo', 2));
  context.mock.timers.tick(1000);
  const id = await as(a, (model) =>
    model.checkIn({
      operationId: 'after-off',
      venueId: 'oslo:venue',
      occurredAt: Date.now(),
      timeZone: 'Europe/Oslo',
      audience: 'friends',
      privacyRevision: 3,
    }),
  );
  assert.ok(id);
  assert.equal(await t.run(async (ctx) => maySeeVisit(ctx, b, (await ctx.db.get(id!))!)), true);
});

test('the emergency sharing switch blocks publication and reads while retaining private logging and Ghost controls', async (context) => {
  const { as, a, b, connect, checkIn } = await database(context);
  await connect();
  await checkIn();
  process.env.GAUTE_SHARING_PAUSED = '1';
  assert.deepEqual(await as(b, (model) => model.presence()), []);
  await assert.rejects(checkIn(), /temporarily unavailable/);
  assert.ok(await checkIn({ audience: 'private' }));
  const ghost = await as(a, (model) => model.setGhost('tonight', 'Europe/Oslo', 0));
  assert.equal(ghost.mode, 'tonight');
  assert.deepEqual(await as(a, (model) => model.inbox()), []);
});

test('availability and a destination share intent without producing a visit or physical presence', async (context) => {
  const { t, as, a, b, connect } = await database(context);
  await connect();
  const input = {
    operationId: 'status-1',
    kind: 'available' as const,
    occurredAt: Date.now(),
    timeZone: 'Europe/Oslo',
    privacyRevision: 0,
    ghostExceptionConfirmed: false,
  };
  await as(a, (model) => model.setIntent(input));
  assert.equal((await as(b, (model) => model.friendIntents()))[0].kind, 'available');
  assert.deepEqual(await as(b, (model) => model.presence()), []);
  assert.equal((await t.run((ctx) => ctx.db.query('visits').collect())).length, 0);
  const eta = Date.now() + 60_000;
  await as(a, (model) =>
    model.setIntent({
      ...input,
      operationId: 'heading-1',
      kind: 'heading',
      venueId: 'oslo:venue',
      eta,
    }),
  );
  context.mock.timers.tick(120_000);
  const heading = (await as(b, (model) => model.friendIntents()))[0];
  assert.equal(heading.kind, 'heading');
  assert.equal(heading.eta, eta);
  assert.deepEqual(await as(b, (model) => model.presence()), []);
  await as(a, (model) => model.stopIntent());
  await as(a, (model) =>
    model.setIntent({
      ...input,
      operationId: 'heading-1',
      kind: 'heading',
      venueId: 'oslo:venue',
      eta,
    }),
  );
  assert.deepEqual(await as(b, (model) => model.friendIntents()), []);
});
test('a Ghost exception reveals only the selected status and a later restriction withdraws it', async (context) => {
  const { as, a, b, connect, checkIn } = await database(context);
  await connect();
  await checkIn();
  await as(a, (model) => model.setGhost('tonight', 'Europe/Oslo', 0));
  const input = {
    operationId: 'ghost-status',
    kind: 'available' as const,
    occurredAt: Date.now(),
    timeZone: 'Europe/Oslo',
    privacyRevision: 1,
    ghostExceptionConfirmed: false,
  };
  await assert.rejects(
    as(a, (model) => model.setIntent(input)),
    /Confirm this status/,
  );
  await as(a, (model) => model.setIntent({ ...input, ghostExceptionConfirmed: true }));
  assert.equal((await as(b, (model) => model.friendIntents())).length, 1);
  assert.deepEqual(await as(b, (model) => model.presence()), []);
  assert.equal((await as(a, (model) => model.ghostStatus())).mode, 'tonight');
  await as(a, (model) => model.setGhost('indefinite', 'Europe/Oslo', 1));
  assert.deepEqual(await as(b, (model) => model.friendIntents()), []);
});
test('new friendships, blocks, mute and expiry limit status access, and old replay cannot renew it', async (context) => {
  const { as, a, b, connect } = await database(context);
  const input = {
    operationId: 'before-friend',
    kind: 'available' as const,
    occurredAt: Date.now(),
    timeZone: 'Europe/Oslo',
    privacyRevision: 0,
    ghostExceptionConfirmed: false,
  };
  await as(a, (model) => model.setIntent(input));
  await connect();
  assert.deepEqual(await as(b, (model) => model.friendIntents()), []);
  await as(a, (model) => model.setIntent({ ...input, operationId: 'after-friend' }));
  assert.equal((await as(b, (model) => model.friendIntents())).length, 1);
  await as(b, (model) => model.setMute(a, true));
  assert.deepEqual(await as(b, (model) => model.friendIntents()), []);
  await as(b, (model) => model.setMute(a, false));
  context.mock.timers.tick(12 * 3_600_000);
  assert.deepEqual(await as(b, (model) => model.friendIntents()), []);
  await as(a, (model) => model.setIntent({ ...input, operationId: 'late-replay' }));
  assert.deepEqual(await as(b, (model) => model.friendIntents()), []);
});

test('operation-level deletion fences an unknown/in-flight creation without disclosing any visit', async (context) => {
  const { t, a, b, as, connect, input } = await database(context);
  await connect();
  const original = input();
  await as(a, (model) => model.restrictVisit(original.operationId, true));
  assert.equal(await as(a, (model) => model.checkIn(original)), null);
  assert.deepEqual(await as(b, (model) => model.presence()), []);
  assert.equal((await t.run((ctx) => ctx.db.query('visits').collect())).length, 0);
});
test('withdrawal before creation preserves private history, original idempotency and the server history revision', async (context) => {
  const { t, a, b, as, connect, input } = await database(context);
  await connect();
  const original = input();
  await as(a, (model) => model.restrictVisit(original.operationId, false));
  const id = await as(a, (model) => model.checkIn(original));
  const row = await t.run((ctx) => ctx.db.get(id!));
  assert.equal(row?.audience, 'private');
  assert.equal(row?.occurredAt, original.occurredAt);
  assert.equal(await as(a, (model) => model.checkIn(original)), id);
  assert.deepEqual(await as(b, (model) => model.presence()), []);
  await as(a, (model) => model.restrictVisit(original.operationId, true));
  assert.equal(await as(a, (model) => model.checkIn(original)), null);
  assert.equal((await t.run((ctx) => ctx.db.get(a)))?.visitRevision, 3);
});

test('long-offline private history retains its original date without becoming fresh shared presence', async (context) => {
  const { t, a, b, as, connect, input } = await database(context);
  await connect();
  const original = input({ audience: 'private', occurredAt: Date.now() - 90 * 86400000 });
  const id = await as(a, (model) => model.checkIn(original));
  assert.equal((await t.run((ctx) => ctx.db.get(id!)))?.occurredAt, original.occurredAt);
  assert.deepEqual(await as(b, (model) => model.presence()), []);
  await assert.rejects(
    as(a, (model) =>
      model.checkIn({ ...original, operationId: 'old-shared', audience: 'friends' }),
    ),
    /supported range/,
  );
});

test('departure targets one operation, retains shared history and cannot clear a newer device check-in', async (context) => {
  const { t, a, b, as, connect, input } = await database(context);
  await connect();
  const first = input();
  const firstId = await as(a, (model) => model.checkIn(first));
  context.mock.timers.tick(1000);
  const newer = input();
  const newerId = await as(a, (model) => model.checkIn(newer));
  await as(a, (model) => model.finishVisit(first.operationId));
  assert.equal((await t.run((ctx) => ctx.db.query('socialPresence').unique()))!.visitId, newerId);
  assert.equal((await as(b, (model) => model.presence())).length, 1);
  await as(a, (model) => model.finishVisit(newer.operationId));
  assert.deepEqual(await as(b, (model) => model.presence()), []);
  const row = await t.run((ctx) => ctx.db.get(firstId!));
  assert.equal(row!.audience, 'friends');
  assert.ok(row!.endedAt);
  assert.equal(await as(a, (model) => model.checkIn(newer)), newerId);
  assert.deepEqual(await as(b, (model) => model.presence()), []);
});

test('departure fences an unknown arrival without clearing newer intent or another owner', async (context) => {
  const { t, a, b, as, input } = await database(context);
  const delayed = input();
  await as(a, (model) => model.finishVisit(delayed.operationId));
  await as(a, (model) =>
    model.setIntent({
      operationId: 'newer-availability',
      kind: 'available',
      occurredAt: Date.now(),
      timeZone: 'Europe/Oslo',
      privacyRevision: 0,
      ghostExceptionConfirmed: false,
    }),
  );
  const visit = await as(a, (model) => model.checkIn(delayed));
  assert.equal((await t.run((ctx) => ctx.db.get(visit!)))!.audience, 'private');
  assert.ok((await t.run((ctx) => ctx.db.get(visit!)))!.endedAt);
  assert.ok(await as(a, (model) => model.ownIntent()));
  assert.deepEqual(await t.run((ctx) => ctx.db.query('socialPresence').collect()), []);
  const other = await as(b, (model) => model.checkIn(delayed));
  assert.notEqual(other, visit);
  assert.equal((await t.run((ctx) => ctx.db.get(other!)))!.endedAt, undefined);
});

test('status cancellation fences an unknown action and never clears a newer device status', async (context) => {
  const { a, as } = await database(context);
  const first = {
    operationId: 'cancelled-intent',
    kind: 'available' as const,
    occurredAt: Date.now(),
    timeZone: 'Europe/Oslo',
    privacyRevision: 0,
    ghostExceptionConfirmed: false,
  };
  await as(a, (model) => model.finishIntent(first.operationId));
  await as(a, (model) => model.setIntent(first));
  assert.equal(await as(a, (model) => model.ownIntent()), null);
  const newer = { ...first, operationId: 'new-device-intent' };
  await as(a, (model) => model.setIntent(newer));
  await as(a, (model) => model.finishIntent(first.operationId));
  assert.equal((await as(a, (model) => model.ownIntent()))!.operationId, newer.operationId);
  await as(a, (model) => model.finishIntent(newer.operationId));
  await as(a, (model) => model.setIntent(newer));
  assert.equal(await as(a, (model) => model.ownIntent()), null);
});

test('historical friend discovery excludes current presence, private visits, new-friend backfill and Ghost withdrawals without a raw cursor', async (context) => {
  const { t, as, a, b, c, connect, checkIn } = await database(context);
  await connect();
  await checkIn();
  assert.deepEqual(await t.run((ctx) => sharedFriendHistory(ctx, b, a)), []);
  await as(a, (model) => model.leave());
  const shared = await t.run((ctx) => sharedFriendHistory(ctx, b, a));
  assert.equal(shared.length, 1);
  assert.deepEqual(Object.keys(shared[0]).sort(), ['occurredAt', 'venueId', 'venueName']);
  assert.deepEqual(await t.run((ctx) => sharedFriendHistory(ctx, c, a)), []);
  await as(a, (model) => model.setGhost('tonight', 'Europe/Oslo', 0));
  assert.deepEqual(await t.run((ctx) => sharedFriendHistory(ctx, b, a)), []);
});

test('delayed Tokyo check-in cannot borrow an overlapping newer Los Angeles night after Tokyo 06:00', async (context) => {
  const { t, a, b, as, connect, checkIn } = await database(context);
  await connect();
  context.mock.timers.tick(61 * 60_000);
  const { resolveSocialNight } = await import('../src/lib/social-night');
  const newerNight = resolveSocialNight(Date.now(), 'America/Los_Angeles');
  await t.run((ctx) =>
    ctx.db.insert('socialPolicies', { ownerId: a, ghost: 'off', night: newerNight }),
  );
  const occurredAt = Date.UTC(2026, 9, 23, 20, 59);
  const id = (await checkIn({ occurredAt, timeZone: 'Asia/Tokyo' }))!;
  const visit = (await t.run((ctx) => ctx.db.get(id)))!;
  assert.equal(visit.night.timeZone, 'Asia/Tokyo');
  assert.equal(visit.night.expiresAt, Date.UTC(2026, 9, 23, 21));
  assert.deepEqual(await as(b, (m) => m.presence()), []);
  assert.equal(
    (await as(b, (m) => m.inbox())).some((item) => item.kind === 'check-in'),
    false,
  );
  assert.deepEqual(await t.run((ctx) => ctx.db.query('socialPresence').collect()), []);
  await as(a, (m) =>
    m.setIntent({
      operationId: 'expired-tokyo-intent',
      kind: 'available',
      occurredAt,
      timeZone: 'Asia/Tokyo',
      privacyRevision: 0,
      ghostExceptionConfirmed: false,
    }),
  );
  assert.deepEqual(await as(b, (m) => m.friendIntents()), []);
  const policy = await t.run((ctx) =>
    ctx.db
      .query('socialPolicies')
      .withIndex('owner', (q) => q.eq('ownerId', a))
      .unique(),
  );
  assert.deepEqual(policy!.night, newerNight);
});

test('venue/time corrections are owner-only, private, retry-safe and invalidate shared derived views across hidden nights', async (context) => {
  const { t, as, a, b, connect, input } = await database(context);
  await connect();
  await t.run((ctx) => ctx.db.insert('venues', { key: 'oslo:other', name: 'Correct venue' }));
  const creation = input({ occurredAt: Date.now() - 60_000 });
  const id = (await as(a, (m) => m.checkIn(creation)))!;
  const original = (await t.run((ctx) => ctx.db.get(id)))!;
  const correctedAt = Date.now() - 24 * 3_600_000;
  await t.run((ctx) =>
    ctx.db.insert('hiddenPeriods', {
      ownerId: a,
      startsAt: correctedAt - 1,
      endsAt: correctedAt + 1,
    }),
  );
  const correction = {
    operationId: 'visit-correction-1',
    visitId: id,
    expectedVenueId: original.venueId,
    expectedOccurredAt: original.occurredAt,
    venueId: 'oslo:other',
    occurredAt: correctedAt,
  };
  await assert.rejects(
    as(b, (m) => m.correctVisit(correction)),
    /unavailable/,
  );
  await as(a, (m) => m.correctVisit(correction));
  const revision = (await t.run((ctx) => ctx.db.get(a)))!.visitRevision;
  await as(a, (m) => m.correctVisit(correction));
  assert.equal((await t.run((ctx) => ctx.db.get(a)))!.visitRevision, revision);
  await assert.rejects(
    as(a, (m) => m.correctVisit({ ...correction, occurredAt: correctedAt - 1 })),
    /operation changed/,
  );
  await assert.rejects(
    as(a, (m) => m.correctVisit({ ...correction, operationId: 'other-correction' })),
    /visit changed/,
  );
  const corrected = (await t.run((ctx) => ctx.db.get(id)))!;
  assert.equal(corrected.audience, 'private');
  assert.equal(corrected.venueId, 'oslo:other');
  assert.equal(corrected.occurredAt, correctedAt);
  assert.deepEqual(corrected.night, original.night);
  assert.ok(corrected.withdrawnAt);
  assert.deepEqual(await as(b, (m) => m.presence()), []);
  assert.equal(
    (await as(b, (m) => m.inbox())).some((item) => item.kind === 'check-in'),
    false,
  );
  const places = await t.run((ctx) => ctx.db.query('personalPlaces').collect());
  assert.deepEqual(
    places.map((place) => [place.venueId, place.visits, place.firstVisitAt, place.lastVisitAt]),
    [['oslo:other', 1, correctedAt, correctedAt]],
  );
  assert.equal(await as(a, (m) => m.checkIn(creation)), id);
  assert.equal((await t.run((ctx) => ctx.db.get(id)))!.occurredAt, correctedAt);
});

test('a correction out of an originally hidden night keeps its original night and stays private', async (context) => {
  const { t, as, a, checkIn } = await database(context);
  const id = (await checkIn({ audience: 'private' }))!;
  const original = (await t.run((ctx) => ctx.db.get(id)))!;
  await t.run((ctx) =>
    ctx.db.insert('hiddenPeriods', {
      ownerId: a,
      startsAt: original.night.startsAt,
      endsAt: original.night.expiresAt,
    }),
  );
  await as(a, (m) =>
    m.correctVisit({
      operationId: 'hidden-time-correction',
      visitId: id,
      expectedVenueId: original.venueId,
      expectedOccurredAt: original.occurredAt,
      venueId: original.venueId,
      occurredAt: original.night.startsAt - 3_600_000,
    }),
  );
  const corrected = (await t.run((ctx) => ctx.db.get(id)))!;
  assert.deepEqual(corrected.night, original.night);
  assert.equal(corrected.occurredAt, original.night.startsAt - 3_600_000);
  assert.equal(corrected.audience, 'private');
  assert.ok(corrected.withdrawnAt);
});

test('correcting group attendance withdraws the group projection without changing newer attendance and preserves place totals', async (context) => {
  const { t, a, b, as, input } = await database(context);
  const { SharedQueue } = await import('../convex/model');
  const host = await t.run((ctx) => new SharedQueue(ctx).create('Alice'));
  const guest = await t.run((ctx) => new SharedQueue(ctx).member(host.token, { name: 'Bob' }));
  const linkId = await t.run(async (ctx) => {
    const queue = new SharedQueue(ctx);
    await queue.linkPerson(host.token, guest.memberToken, (await ctx.db.get(b))!);
    await queue.linkPerson(host.token, host.memberToken, (await ctx.db.get(a))!);
    return (await ctx.db
      .query('personGroupLinks')
      .withIndex('person', (q) => q.eq('personId', a))
      .unique())!._id;
  });
  const creation = input({
    audience: 'group',
    groupLinkId: linkId,
    groupAudience: [host.memberId, guest.memberId],
  });
  const id = (await as(a, (m) => m.checkIn(creation)))!;
  const view = () =>
    t.run((ctx) =>
      new SharedQueue(ctx).get(host.token, { memberToken: guest.memberToken, viewerPerson: b }),
    );
  assert.equal(
    (await view()).metadata.members.find((m) => m.id === host.memberId)?.checkedInVenueId,
    'oslo:venue',
  );
  const old = (await t.run((ctx) => ctx.db.get(id)))!;
  await as(a, (m) =>
    m.correctVisit({
      operationId: 'group-visit-correction',
      visitId: id,
      expectedVenueId: old.venueId,
      expectedOccurredAt: old.occurredAt,
      venueId: old.venueId,
      occurredAt: old.occurredAt - 3_600_000,
    }),
  );
  assert.equal(
    (await view()).metadata.members.find((m) => m.id === host.memberId)?.checkedInVenueId,
    undefined,
  );
  context.mock.timers.tick(60_000);
  const latest = (await as(a, (m) => m.checkIn(input())))!;
  const corrected = (await t.run((ctx) => ctx.db.get(id)))!;
  await as(a, (m) =>
    m.correctVisit({
      operationId: 'old-visit-correction-again',
      visitId: id,
      expectedVenueId: corrected.venueId,
      expectedOccurredAt: corrected.occurredAt,
      venueId: corrected.venueId,
      occurredAt: corrected.occurredAt - 60_000,
    }),
  );
  const presence = await t.run((ctx) =>
    ctx.db
      .query('socialPresence')
      .withIndex('owner', (q) => q.eq('ownerId', a))
      .unique(),
  );
  assert.equal(presence!.visitId, latest);
  const place = await t.run((ctx) =>
    ctx.db
      .query('personalPlaces')
      .withIndex('ownerVenue', (q) => q.eq('ownerId', a).eq('venueId', old.venueId))
      .unique(),
  );
  assert.equal(place!.visits, 2);
  assert.equal(place!.firstVisitAt, corrected.occurredAt - 60_000);
  assert.equal(place!.lastVisitAt, Date.now());
});

test('legacy claimed friend links are reusable and record each new acceptance', async (context) => {
  const { t, as, a, b, c, connect } = await database(context);
  const invite = await connect();
  await t.run((ctx) => ctx.db.patch(invite.inviteId, { claimedBy: b, acceptedCount: undefined }));
  await as(c, (model) => model.acceptFriendInvite(invite.inviteId, invite.token));
  assert.equal((await as(a, (model) => model.friends())).length, 2);
  assert.equal((await t.run((ctx) => ctx.db.get(invite.inviteId)))?.acceptedCount, 2);
  await as(c, (model) => model.acceptFriendInvite(invite.inviteId, invite.token));
  assert.equal((await t.run((ctx) => ctx.db.get(invite.inviteId)))?.acceptedCount, 2);
});
