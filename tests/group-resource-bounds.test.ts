import test from 'node:test';
import { groupApi } from './group-harness';
import assert from 'node:assert/strict';
import { database } from './convex-fixture';
import { internal } from '../convex/_generated/api';
import type { Id } from '../convex/_generated/dataModel';

const auth = (member: { memberToken: string }) => ({ memberToken: member.memberToken });
const report = { action: 'report', target: 'group', targetId: '', reason: 'other' };
const memberGroup = async (t: ReturnType<typeof database>['t']) =>
  (await t.run((ctx) => ctx.db.query('groups').first()))!;
const event = (memberId: string, recipientId: string) => ({
  id: 'event',
  revision: 1,
  kind: 'come-here',
  memberId,
  memberName: 'Sender',
  venueId: 'bar',
  venueName: 'Bar',
  createdAt: '2026-10-29',
  recipientIds: [recipientId],
});

test('retained reports have a group-wide admission bound without erasing unresolved evidence', async () => {
  const { queue, t } = database(true);
  const host = await queue.create('Host');
  const group = await memberGroup(t);
  const ids = await t.run(async (ctx) => {
    const ids: Id<'contentReports'>[] = [];
    for (let n = 0; n < 100; n++)
      ids.push(
        await ctx.db.insert('contentReports', {
          groupId: group._id,
          reporterHash: 'earlier-reporter',
          target: 'group',
          targetId: '',
          reason: 'other',
          details: '',
          evidence: 'Unresolved concern',
          status: 'open',
          createdAt: 1,
        }),
      );
    return ids;
  });
  await assert.rejects(() => queue.safety(host.token, report, auth(host)), { status: 429 });
  assert.equal((await t.query(internal.moderation.pending, {})).length, 100);
  await t.run((ctx) => ctx.db.delete(ids[0]));
  const { viewToken } = await queue.viewShare(host.token, auth(host));
  assert.ok('reportId' in (await queue.safety(viewToken, report)));
  assert.equal((await t.query(internal.moderation.pending, {})).length, 100);
});

test('deletion resumes bounded report, legacy push and operation cleanup across transactions', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const { queue, t } = database(true);
  const host = await queue.create('Host');
  const peer = await queue.member(host.token, { name: 'Peer' });
  const group = await memberGroup(t);
  for (let offset = 0; offset < 1000; offset += 25)
    await t.run(async (ctx) => {
      for (let n = offset; n < offset + 25; n++)
        await ctx.db.insert('contentReports', {
          groupId: group._id,
          reporterId: n % 10 ? host.memberId : peer.memberId,
          reporterHash: 'historical',
          target: 'group',
          targetId: '',
          reason: 'other',
          details: '',
          evidence: '\uffff'.repeat(6000),
          status: 'open',
          createdAt: n,
        });
    });
  await assert.rejects(
    () => t.run((ctx) => ctx.db.query('contentReports').collect()),
    /limit|bytes/i,
  );
  for (let n = 0; n < 22; n++)
    await t.run((ctx) =>
      ctx.db.insert('pushDeliveries', {
        groupId: group._id,
        groupKey: group.key,
        memberId: host.memberId,
        token: 'x'.repeat(800000),
        language: 'en',
        event: event(peer.memberId, host.memberId),
        attempts: 0,
        expiresAt: Date.now() + 60000,
        nextAttemptAt: Date.now(),
      }),
    );
  for (let offset = 0; offset < 2500; offset += 100)
    await t.run(async (ctx) => {
      for (let n = offset; n < offset + 100; n++)
        await ctx.db.insert('operations', {
          groupId: group._id,
          memberId: host.memberId,
          key: 'old-edit-' + n,
        });
    });
  const args = { token: host.token, memberToken: host.memberToken };
  let result = await t.mutation(groupApi.deleteMembership, args);
  assert.deepEqual(result, { deleted: false, pending: true });
  await assert.rejects(() => queue.member(host.token, { name: 'New peer' }), { status: 503 });
  await assert.rejects(() => queue.safety(host.token, report, auth(peer)), { status: 503 });
  assert.equal((await queue.get(host.token, auth(peer))).metadata.members.length, 2);
  let calls = 1;
  while (!result.deleted && calls++ < 100)
    result = await t.mutation(groupApi.deleteMembership, args);
  assert.deepEqual(result, { deleted: true });
  assert.ok(calls > 20 && calls < 100);
  assert.equal((await t.run((ctx) => ctx.db.query('contentReports').collect())).length, 100);
  assert.equal((await t.run((ctx) => ctx.db.query('pushDeliveries').collect())).length, 0);
  assert.equal((await t.run((ctx) => ctx.db.query('operations').collect())).length, 0);
  assert.equal((await queue.get(host.token, auth(peer))).metadata.members.length, 1);
  await assert.rejects(() => queue.get(host.token, auth(host)), { status: 403 });
  assert.deepEqual(await t.mutation(groupApi.deleteMembership, args), { deleted: true });
  await queue.deleteMembership(host.token, auth(peer));
  assert.equal((await t.run((ctx) => ctx.db.query('contentReports').collect())).length, 0);
  assert.equal((await t.run((ctx) => ctx.db.query('groups').collect())).length, 0);
  await t.finishAllScheduledFunctions(() => context.mock.timers.tick(0), 500);
});

test('delivery admission stays bounded while preserving the in-app check-in', async () => {
  const { queue, t, seedVenue } = database(true);
  await seedVenue('bar', 'Bar');
  const host = await queue.create('Host');
  const peer = await queue.member(host.token, { name: 'Peer' });
  const group = await memberGroup(t);
  await queue.notifications(
    host.token,
    { action: 'subscribe', pushToken: 'ExpoPushToken[peer]' },
    auth(peer),
  );
  for (let offset = 0; offset < 1000; offset += 100)
    await t.run(async (ctx) => {
      for (let n = offset; n < offset + 100; n++)
        await ctx.db.insert('pushDeliveries', {
          groupId: group._id,
          groupKey: group.key,
          memberId: peer.memberId,
          token: 'ExpoPushToken[peer]',
          language: 'en',
          event: event(host.memberId, peer.memberId),
          attempts: 0,
          expiresAt: Date.now() + 60000,
          nextAttemptAt: Date.now(),
        });
    });
  await queue.presence(host.token, { scope: 'member', venueId: 'bar' }, auth(host));
  assert.equal((await t.run((ctx) => ctx.db.query('pushDeliveries').collect())).length, 1000);
  const snapshot = await queue.get(host.token, auth(peer));
  assert.equal(snapshot.metadata.notifications.length, 1);
  assert.equal(snapshot.metadata.notifications[0].kind, 'check-in');
});

test('pending delivery rechecks both member block lists and recovery reclaims invalid jobs', async () => {
  const { queue, t } = database(true);
  const host = await queue.create('Host');
  const peer = await queue.member(host.token, { name: 'Peer' });
  const group = await memberGroup(t);
  await queue.notifications(
    host.token,
    { action: 'subscribe', pushToken: 'ExpoPushToken[peer]' },
    auth(peer),
  );
  const delivered = event(host.memberId, peer.memberId);
  const id = await t.run(async (ctx) => {
    await ctx.db.insert('notifications', {
      groupId: group._id,
      key: delivered.id,
      value: delivered,
    });
    return ctx.db.insert('pushDeliveries', {
      groupId: group._id,
      groupKey: group.key,
      memberId: peer.memberId,
      token: 'ExpoPushToken[peer]',
      language: 'en',
      event: delivered,
      attempts: 0,
      expiresAt: Date.now() + 60000,
      nextAttemptAt: Date.now(),
    });
  });
  assert.ok(await t.query(internal.push.pending, { id }));
  await t.run(async (ctx) => {
    const member = await ctx.db
      .query('members')
      .withIndex('groupKey', (q) => q.eq('groupId', group._id).eq('key', host.memberId))
      .unique();
    await ctx.db.patch(member!._id, {
      value: { ...member!.value, blockedMemberIds: [peer.memberId] },
    });
  });
  assert.equal(await t.query(internal.push.pending, { id }), null);
  await t.mutation(internal.push.recover, {});
  assert.equal(await t.run((ctx) => ctx.db.get(id)), null);
});

test('deletion completes without its client and stale continuations cannot delete peers', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const { queue, t } = database(true);
  const host = await queue.create('Host');
  const peer = await queue.member(host.token, { name: 'Peer' });
  const args = { token: host.token, memberToken: host.memberToken };
  assert.deepEqual(await t.mutation(groupApi.deleteMembership, args), {
    deleted: false,
    pending: true,
  });
  const group = await memberGroup(t);
  const continuation = group.metadata.deletion.continuation;
  await t.finishAllScheduledFunctions(() => context.mock.timers.tick(0));
  assert.equal((await queue.get(host.token, auth(peer))).metadata.members.length, 1);
  assert.equal(
    await t.mutation(internal.groups.continueDeletion, { groupId: group._id, continuation }),
    null,
  );
  assert.deepEqual(await t.mutation(groupApi.deleteMembership, args), { deleted: true });
  await queue.member(host.token, { name: 'New peer' });
  assert.equal((await queue.get(host.token, auth(peer))).metadata.members.length, 2);
});

test('deletion recovery recreates continuation schedules absent from a restored export', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const { queue, t } = database(true);
  const host = await queue.create('Host');
  const peer = await queue.member(host.token, { name: 'Peer' });
  await t.mutation(groupApi.deleteMembership, {
    token: host.token,
    memberToken: host.memberToken,
  });
  await t.run(async (ctx) => {
    for (const job of await ctx.db.system.query('_scheduled_functions').collect())
      if (job.state.kind === 'pending') await ctx.scheduler.cancel(job._id);
  });
  assert.ok((await memberGroup(t)).metadata.deletion);
  await t.mutation(internal.groups.recoverDeletions, {});
  await t.finishAllScheduledFunctions(() => context.mock.timers.tick(0));
  assert.equal((await queue.get(host.token, auth(peer))).metadata.members.length, 1);
  assert.equal((await memberGroup(t)).metadata.deletion, undefined);
});
