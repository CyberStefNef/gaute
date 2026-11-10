import test from 'node:test';
import assert from 'node:assert/strict';
import { database } from './convex-fixture';
import { internal } from '../convex/_generated/api';

const item = {
  id: 'stop',
  venueId: 'bar',
  venue: 'Bar',
  beer: 'Pils',
  price: 50,
  ml: 500,
  done: false,
  note: '',
  condition: 'Regular',
  addedAt: '2026-10-24',
  rank: 0,
};
async function fixture() {
  const f = database();
  await f.seedVenue('bar', 'Bar');
  const host = await f.queue.create('Host'),
    peer = await f.queue.member(host.token, { name: 'Peer' });
  const auth = { memberToken: host.memberToken },
    other = { memberToken: peer.memberToken };
  await f.queue.apply(host.token, [{ id: 'add-stop', type: 'add', itemId: item.id, item }], auth);
  return { ...f, host, peer, auth, other };
}

test('morning closes the evening without a client, preserves the crew and fences old expiry jobs', async (context) => {
  context.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.UTC(2026, 9, 24, 20) });
  const { queue: q, t, host, peer, auth } = await fixture();
  await q.lifecycle(host.token, { action: 'save', name: 'Regulars', eveningRevision: 1 }, auth);
  await q.apply(host.token, [{ id: 'morning-add', type: 'add', itemId: item.id, item }], auth);
  await q.presence(host.token, { scope: 'member', venueId: 'bar' }, auth);
  const [group] = await t.run((ctx) => ctx.db.query('groups').collect());
  // Oslo changes from daylight time tonight: 06:00 is 05:00 UTC.
  const deadline = Date.UTC(2026, 9, 25, 5);
  assert.equal(group.eveningExpiresAt, deadline);
  context.mock.timers.setTime(deadline);
  const guarded = await q.get(host.token, auth);
  assert.equal(guarded.metadata!.eveningClosedAt, deadline);
  assert.equal(guarded.metadata!.members[0].checkedInVenueId, undefined);
  await assert.rejects(
    q.apply(
      host.token,
      [{ id: 'morning-edit', type: 'patch', itemId: item.id, patch: { note: 'Too late' } }],
      auth,
    ),
    /Tonight has ended/,
  );
  await t.mutation(internal.groups.expireEvening, { groupId: group._id, eveningRevision: 1 });
  const ended = await q.get(host.token, auth);
  assert.equal(ended.metadata!.name, 'Regulars');
  assert.equal(ended.metadata!.members.length, 2);
  assert.equal(ended.items.length, 1);
  assert.ok(ended.metadata!.members.every((member) => member.leftTonight));
  const closedRevision = ended.revision;
  await t.mutation(internal.groups.expireEvening, { groupId: group._id, eveningRevision: 1 });
  assert.equal((await q.get(host.token, auth)).revision, closedRevision);
  await q.lifecycle(
    host.token,
    { action: 'start', eveningRevision: 1, operationId: 'next-morning' },
    auth,
  );
  await t.mutation(internal.groups.expireEvening, { groupId: group._id, eveningRevision: 1 });
  const restarted = await q.get(host.token, auth);
  assert.equal(restarted.metadata!.eveningClosedAt, undefined);
  assert.equal(restarted.metadata!.eveningRevision, 2);
  assert.equal(
    restarted.metadata!.members.find((member) => member.id === peer.memberId)!.leftTonight,
    true,
  );
});

test('legacy and restored groups recover morning closure in bounded background jobs', async (context) => {
  context.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.UTC(2026, 9, 24, 20) });
  const { queue: q, t, host, auth } = await fixture();
  const [group] = await t.run((ctx) => ctx.db.query('groups').collect());
  await t.run((ctx) =>
    ctx.db.patch(group._id, {
      metadata: { adminMemberId: host.memberId },
      eveningExpiresAt: undefined,
    }),
  );
  context.mock.timers.setTime(Date.UTC(2026, 9, 26, 10));
  await t.mutation(internal.groups.recoverEvenings, {});
  context.mock.timers.tick(0);
  await t.finishInProgressScheduledFunctions();
  const stored = await t.run((ctx) => ctx.db.get(group._id));
  assert.equal(stored!.metadata.eveningClosedAt, Date.UTC(2026, 9, 25, 5));
  assert.ok((await q.get(host.token, auth)).metadata!.eveningClosedAt);
});

test('the creator timezone freezes the evening deadline and before-06:00 creation ends that morning', async (context) => {
  context.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.UTC(2026, 9, 24, 18) });
  const { queue: q, t } = database();
  const host = await q.create('Tokyo crew', undefined, undefined, 'Asia/Tokyo');
  const [group] = await t.run((ctx) => ctx.db.query('groups').collect());
  assert.equal(group.eveningExpiresAt, Date.UTC(2026, 9, 24, 21));
  context.mock.timers.setTime(group.eveningExpiresAt!);
  await t.mutation(internal.groups.expireEvening, { groupId: group._id, eveningRevision: 1 });
  assert.ok((await q.get(host.token, { memberToken: host.memberToken })).metadata!.eveningClosedAt);
});

test('the scheduled job closes an unattended evening at exactly 06:00', async (context) => {
  context.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.UTC(2026, 10, 10, 4, 59) });
  const { queue: q, t } = database();
  await q.create('Unattended');
  context.mock.timers.tick(60_000);
  await t.finishInProgressScheduledFunctions();
  const [group] = await t.run((ctx) => ctx.db.query('groups').collect());
  assert.equal(group.metadata.eveningClosedAt, Date.UTC(2026, 10, 10, 5));
  assert.equal(group.eveningExpiresAt, undefined);
});

test('operator closure ends all existing open evenings early and excludes newly created groups', async (context) => {
  context.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.UTC(2026, 10, 10, 18) });
  const { queue: q, t } = database();
  const first = await q.create('Existing');
  const cutoff = Date.now();
  context.mock.timers.tick(1000);
  const newer = await q.create('Newer');
  const result = await t.mutation(internal.groups.closeOpenEvenings, { createdBefore: cutoff });
  assert.equal(result.scheduled, 1);
  assert.equal(result.cursor, null);
  context.mock.timers.tick(0);
  await t.finishInProgressScheduledFunctions();
  assert.ok((await q.get(first.token, first)).metadata!.eveningClosedAt);
  assert.equal((await q.get(newer.token, newer)).metadata!.eveningClosedAt, undefined);
  assert.deepEqual(await t.query(internal.groups.eveningStatus, {}), {
    open: 1,
    closed: 1,
    pendingDeletion: 0,
    cursor: null,
  });
  const [old] = await t.run((ctx) => ctx.db.query('groups').collect());
  await q.lifecycle(
    first.token,
    { action: 'start', eveningRevision: 1, operationId: 'after-operator' },
    first,
  );
  await t.mutation(internal.groups.closeOpenEvening, { groupId: old._id, eveningRevision: 1 });
  assert.equal((await q.get(first.token, first)).metadata!.eveningClosedAt, undefined);
});
