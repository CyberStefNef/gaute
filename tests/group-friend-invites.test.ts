import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { makeFunctionReference } from 'convex/server';
import { database } from './convex-fixture';
import { withEnv } from './test-env';
import { ensurePerson } from '../convex/personIdentity';
import { SharedQueue } from '../convex/model';
import { SocialModel } from '../convex/socialModel';
import { authComponent } from '../convex/auth';
import type { Id } from '../convex/_generated/dataModel';

async function fixture(context: TestContext) {
  context.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.UTC(2026, 10, 9, 20) });
  withEnv(context, {
    GAUTE_SHARING_PAUSED: undefined,
    GAUTE_RESTORE_MODE: undefined,
    GAUTE_PRIVATE_DATA_KEYS: JSON.stringify({
      active: 'test',
      keys: { test: Buffer.alloc(32, 7).toString('base64') },
    }),
  });
  const { t, queue } = database();
  const [a, b, c] = await t.run(async (ctx) =>
    Promise.all(
      ['Alice', 'Bob', 'Carol'].map(async (name) => {
        const id = await ensurePerson(ctx, name);
        await ctx.db.patch(id, { displayName: name });
        return id;
      }),
    ),
  );
  context.mock.method(
    authComponent,
    'getAuthUser',
    async (ctx: any) => ({ _id: (await ctx.auth.getUserIdentity()).subject }) as never,
  );
  const social = <T>(id: Id<'people'>, fn: (model: SocialModel) => Promise<T>) =>
    t.run(async (ctx) => fn(new SocialModel(ctx, (await ctx.db.get(id))!)));
  const friend = await social(a, (m) => m.createFriendInvite());
  await social(b, (m) => m.acceptFriendInvite(friend.inviteId, friend.token));
  const host = await queue.create('Alice');
  await t.run(async (ctx) =>
    new SharedQueue(ctx).linkPerson(host.token, host.memberToken, (await ctx.db.get(a))!),
  );
  const send = (invitees = [b], subject = 'Alice', exception = false) =>
    t
      .withIdentity({ subject })
      .mutation(makeFunctionReference<'mutation'>('groupPrivacy:inviteFriends'), {
        token: host.token,
        memberToken: host.memberToken,
        invitees,
        ghostExceptionConfirmed: exception,
        timeZone: 'Europe/Oslo',
      });
  const inbox = () => social(b, (m) => m.inbox());
  const open = (id: Id<'socialInbox'>, subject = 'Bob') =>
    t
      .withIdentity({ subject })
      .mutation(makeFunctionReference<'mutation'>('groupPrivacy:openFriendInvitation'), {
        id,
        confirm: true,
      });
  return { t, a, b, c, host, queue, social, send, inbox, open };
}

test('group invitations reach only selected friends, keep capabilities encrypted, and retry without duplicates', async (context) => {
  const h = await fixture(context);
  await h.send();
  await h.send();
  const invitations = (await h.inbox()).filter((row) => row.groupInvitation);
  assert.equal(invitations.length, 1);
  assert.ok(!JSON.stringify(invitations).includes(h.host.token));
  const stored = await h.t.run((ctx) => ctx.db.get(invitations[0].id));
  assert.ok(stored?.groupInvite?.sealed);
  assert.ok(!JSON.stringify(stored).includes(h.host.token));
  await assert.rejects(h.open(invitations[0].id, 'Carol'), /unavailable/);
  assert.deepEqual(await h.open(invitations[0].id), { token: h.host.token });
  // Joining still uses the existing durable group join path, after confirmation.
  assert.equal(
    (await h.queue.get(h.host.token, { memberToken: h.host.memberToken })).metadata.members.length,
    1,
  );
});

test('group invitations reject non-friends and stolen membership proofs atomically', async (context) => {
  const h = await fixture(context);
  await assert.rejects(h.send([h.b, h.c]), /unavailable/);
  assert.equal((await h.inbox()).filter((row) => row.groupInvitation).length, 0);
  await assert.rejects(h.send([h.b], 'Carol'), /ownership/);
});

test('removed friendships and blocks revoke invitations, including after friendship is restored', async (context) => {
  const h = await fixture(context);
  await h.send();
  const id = (await h.inbox()).find((row) => row.groupInvitation)!.id;
  await h.social(h.b, (m) => m.removeFriend(h.a));
  assert.equal((await h.inbox()).filter((row) => row.groupInvitation).length, 0);
  await assert.rejects(h.open(id), /unavailable/);
  const next = await h.social(h.a, (m) => m.createFriendInvite());
  await h.social(h.b, (m) => m.acceptFriendInvite(next.inviteId, next.token));
  assert.equal((await h.inbox()).filter((row) => row.groupInvitation).length, 0);
  await h.send();
  assert.ok((await h.inbox()).some((row) => row.groupInvitation));
  await h.social(h.b, (m) => m.setBlock(h.a, true));
  await assert.rejects(h.open(id), /unavailable/);
});

test('expired invitations and closed evenings cannot be opened', async (context) => {
  const h = await fixture(context);
  await h.send();
  const id = (await h.inbox()).find((row) => row.groupInvitation)!.id;
  const stored = await h.t.run((ctx) => ctx.db.get(id));
  await h.t.run(async (ctx) => {
    const group = (await ctx.db.get(stored!.groupInvite!.groupId))!;
    await ctx.db.patch(group._id, { metadata: { ...group.metadata, eveningClosedAt: Date.now() } });
  });
  await assert.rejects(h.open(id), /unavailable/);
  await h.t.run(async (ctx) => {
    const group = (await ctx.db.get(stored!.groupInvite!.groupId))!;
    const { eveningClosedAt: _, ...metadata } = group.metadata;
    await ctx.db.patch(group._id, { metadata });
  });
  context.mock.timers.tick(24 * 3600000);
  await assert.rejects(h.open(id), /unavailable/);
});

test('declining removes invitation access and encrypted capability', async (context) => {
  const h = await fixture(context);
  await h.send();
  const id = (await h.inbox()).find((row) => row.groupInvitation)!.id;
  await h.t
    .withIdentity({ subject: 'Bob' })
    .mutation(makeFunctionReference<'mutation'>('groupPrivacy:declineFriendInvitation'), { id });
  assert.equal((await h.inbox()).filter((row) => row.groupInvitation).length, 0);
  assert.equal((await h.t.run((ctx) => ctx.db.get(id)))!.groupInvite, undefined);
  await assert.rejects(h.open(id), /unavailable/);
});

test('Ghost requires explicit invitation consent and later restrictions hide previous invitations', async (context) => {
  const h = await fixture(context);
  await h.send();
  const id = (await h.inbox()).find((row) => row.groupInvitation)!.id;
  await h.social(h.a, async (m) => {
    const status = await m.ghostStatus();
    return m.setGhost('indefinite', 'Europe/Oslo', status.privacyRevision);
  });
  await assert.rejects(h.open(id), /unavailable/);
  await assert.rejects(h.send(), /Confirm sharing/);
  await h.send([h.b], 'Alice', true);
  assert.ok((await h.inbox()).some((row) => row.groupInvitation));
});
