import test from 'node:test';
import assert from 'node:assert/strict';
import { database } from './convex-fixture';
import { internal } from '../convex/_generated/api';
const pushA = 'ExpoPushToken[aaaaaaaaaaaaaaaaaaaaaa]';
const pushB = 'ExpoPushToken[bbbbbbbbbbbbbbbbbbbbbb]';
test('check-ins enqueue durable jobs for other subscribed members and keep their tokens private', async () => {
  const { queue, t, seedVenue } = database();
  await seedVenue('bar', 'The Bar');
  const host = await queue.create('Gaute');
  const friend = await queue.member(host.token, { name: 'Stef' });
  const auth = { memberToken: host.memberToken },
    other = { memberToken: friend.memberToken };
  await queue.notifications(host.token, { action: 'subscribe', pushToken: pushA }, other);
  await queue.notifications(
    host.token,
    { action: 'subscribe', pushToken: pushB, language: 'nb' },
    other,
  );
  const checked = await queue.presence(host.token, { scope: 'member', venueId: 'bar' }, auth);
  assert.deepEqual(checked.metadata.notifications, []);
  const received = await queue.get(host.token, other);
  assert.equal(received.metadata.notifications[0].venueName, 'The Bar');
  const jobs = await t.run((ctx) => ctx.db.query('pushDeliveries').collect());
  assert.equal(jobs.length, 2);
  assert.ok(jobs.every((j) => j.memberId === friend.memberId));
  for (const secret of [pushA, pushB, 'recipientIds', 'tokenHash'])
    assert.ok(!JSON.stringify(received).includes(secret));
  assert.equal(
    (await queue.presence(host.token, { scope: 'member', venueId: 'bar' }, auth)).revision,
    checked.revision,
  );
  assert.equal((await t.run((ctx) => ctx.db.query('pushDeliveries').collect())).length, 2);
  const { viewToken } = await queue.viewShare(host.token, auth);
  assert.deepEqual((await queue.get(viewToken)).metadata.notifications, []);
  await assert.rejects(queue.comeHere(viewToken, auth), { status: 403 });
});
test('unsubscribing cancels delivery eligibility, and invalid-device receipts remove subscriptions', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const { queue, t, seedVenue } = database();
  await seedVenue('bar', 'Bar');
  const host = await queue.create('Host'),
    friend = await queue.member(host.token, { name: 'Friend' });
  const auth = { memberToken: host.memberToken },
    other = { memberToken: friend.memberToken };
  await queue.notifications(host.token, { action: 'subscribe', pushToken: pushA }, other);
  await queue.presence(host.token, { scope: 'member', venueId: 'bar' }, auth);
  const [job] = await t.run((ctx) => ctx.db.query('pushDeliveries').collect());
  await t.mutation(internal.push.finish, { id: job._id, ticketId: 'ticket-one' });
  assert.equal((await t.query(internal.push.pending, { id: job._id }))?.ticketId, 'ticket-one');
  await queue.notifications(host.token, { action: 'unsubscribe', pushToken: pushA }, other);
  assert.equal(await t.query(internal.push.pending, { id: job._id }), null);
  await queue.notifications(host.token, { action: 'subscribe', pushToken: pushA }, other);
  await t.mutation(internal.push.finish, { id: job._id, unregister: true });
  assert.equal((await t.run((ctx) => ctx.db.query('pushSubscriptions').collect())).length, 0);
  assert.equal((await t.run((ctx) => ctx.db.query('pushDeliveries').collect())).length, 0);
});
test('Come here enforces check-in, membership and cooldown while notifying only other members', async () => {
  const { queue, seedVenue } = database();
  await seedVenue('bar', 'Bar');
  const host = await queue.create('Host');
  await queue.member(host.token, { name: 'Friend' });
  const auth = { memberToken: host.memberToken };
  await assert.rejects(queue.comeHere(host.token, {}), { status: 403 });
  await assert.rejects(queue.comeHere(host.token, auth), { status: 400 });
  await queue.presence(host.token, { scope: 'member', venueId: 'bar' }, auth);
  await queue.comeHere(host.token, auth);
  await assert.rejects(queue.comeHere(host.token, auth), { status: 429 });
});

test('restored deliveries recreate missing schedules once and preserve the receipt delay', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const { queue, t, seedVenue } = database();
  await seedVenue('bar', 'Bar');
  const host = await queue.create('Host'),
    friend = await queue.member(host.token, { name: 'Friend' });
  await queue.notifications(
    host.token,
    { action: 'subscribe', pushToken: pushA },
    { memberToken: friend.memberToken },
  );
  await queue.presence(
    host.token,
    { scope: 'member', venueId: 'bar' },
    { memberToken: host.memberToken },
  );
  const [job] = await t.run((ctx) => ctx.db.query('pushDeliveries').collect());
  const nextAttemptAt = Date.now() + 900000;
  await t.run((ctx) =>
    ctx.db.patch(job._id, { scheduledJob: undefined, ticketId: 'accepted-ticket', nextAttemptAt }),
  );
  await t.mutation(internal.push.recover, {});
  const restored = await t.run((ctx) => ctx.db.get(job._id));
  assert.ok(restored?.scheduledJob);
  assert.equal(restored.nextAttemptAt, nextAttemptAt);
  assert.equal(restored.ticketId, 'accepted-ticket');
  await t.mutation(internal.push.recover, {});
  assert.equal((await t.run((ctx) => ctx.db.get(job._id)))?.scheduledJob, restored.scheduledJob);
});

test('group push claims refresh names and venue details instead of replaying their queued snapshots', async () => {
  const { queue, t, seedVenue } = database();
  await seedVenue('bar', 'Old venue');
  const host = await queue.create('Old name'),
    friend = await queue.member(host.token, { name: 'Friend' });
  await queue.notifications(
    host.token,
    { action: 'subscribe', pushToken: pushA },
    { memberToken: friend.memberToken },
  );
  await queue.presence(
    host.token,
    { scope: 'member', venueId: 'bar' },
    { memberToken: host.memberToken },
  );
  const [job] = await t.run((ctx) => ctx.db.query('pushDeliveries').collect());
  await t.run(async (ctx) => {
    const member = await ctx.db
      .query('members')
      .withIndex('groupKey', (q) => q.eq('groupId', job.groupId).eq('key', host.memberId))
      .unique();
    await ctx.db.patch(member!._id, { value: { ...member!.value, name: 'Current name' } });
    const venue = await ctx.db
      .query('venues')
      .withIndex('key', (q) => q.eq('key', 'bar'))
      .unique();
    await ctx.db.patch(venue!._id, { name: 'Current venue' });
  });
  const claimed = await t.mutation(internal.push.claim, { id: job._id });
  assert.equal(claimed!.event.memberName, 'Current name');
  assert.equal(claimed!.event.venueName, 'Current venue');
  assert.equal(job.event.memberName, 'Old name');
});
