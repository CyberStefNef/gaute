import test from 'node:test';
import { groupApi } from './group-harness';
import assert from 'node:assert/strict';
import { database } from './convex-fixture';
import { internal } from '../convex/_generated/api';
import { safeSharedText } from '../src/lib/content-safety';
import type { Id } from '../convex/_generated/dataModel';

const item = {
  id: 'bar',
  venueId: 'bar',
  venue: 'Test bar',
  beer: 'Lager',
  price: 50,
  ml: 500,
  rank: 0,
  note: '',
  condition: 'Regular menu price',
  done: false,
  addedAt: '2026-10-20',
};
const auth = (member: { memberToken: string }) => ({ memberToken: member.memberToken });
const add = (id: string, note = '') => [
  { id: 'add-' + id, type: 'add', itemId: id, item: { ...item, id, note } },
];
test('report retention starts at resolution and never expires an unresolved concern', async () => {
  const { queue, t } = database();
  const host = await queue.create('Host');
  const reportIds: Id<'contentReports'>[] = [];
  for (let n = 0; n < 3; n++) {
    const result = await queue.safety(
      host.token,
      { action: 'report', target: 'group', targetId: '', reason: 'other' },
      auth(host),
    );
    assert.ok('reportId' in result);
    reportIds.push(result.reportId);
  }
  await t.run(async (ctx) => {
    const old = Date.now() - 91 * 86400000;
    for (const id of reportIds) await ctx.db.patch(id, { createdAt: old });
    await ctx.db.patch(reportIds[0], { status: 'resolved', resolvedAt: Date.now() });
    await ctx.db.patch(reportIds[1], { status: 'resolved', resolvedAt: old });
  });
  assert.equal(await t.mutation(internal.moderation.expire, {}), 1);
  assert.ok(await t.run((ctx) => ctx.db.get(reportIds[0])));
  assert.equal(await t.run((ctx) => ctx.db.get(reportIds[1])), null);
  assert.ok(await t.run((ctx) => ctx.db.get(reportIds[2])));
});

test('shared text rejects abuse and zero-width obfuscation without matching ordinary names', async () => {
  for (const value of ['Scunthorpe', 'Classic bar', 'Anders', 'Øl og venner'])
    assert.equal(safeSharedText(value), true);
  for (const value of ['fuck you', 'f\u200buck', 'heil hitler', 'kill yourself'])
    assert.equal(safeSharedText(value), false);
  const { queue, t } = database();
  await assert.rejects(() => queue.create('fuck you'), /offensive/);
  const host = await queue.create('Host');
  await assert.rejects(() => queue.member(host.token, { name: 'fuck you' }), /offensive/);
  await assert.rejects(() => queue.apply(host.token, add('anonymous')), { status: 403 });
  await queue.apply(host.token, add('good'), auth(host));
  const revision = (await queue.get(host.token)).revision;
  await assert.rejects(
    () =>
      queue.apply(
        host.token,
        [
          { id: 'done', type: 'patch', itemId: 'good', patch: { done: true } },
          { id: 'bad', type: 'patch', itemId: 'good', patch: { note: 'fuck you' } },
        ],
        auth(host),
      ),
    /offensive/,
  );
  const snapshot = await queue.get(host.token);
  assert.equal(snapshot.revision, revision);
  assert.equal(snapshot.items[0].done, false);
  assert.equal((await t.run((ctx) => ctx.db.query('members').collect())).length, 1);
});

test('blocking filters authored content on the server and cancels invitations in both directions', async () => {
  const { queue, t, seedVenue } = database();
  await seedVenue('bar', 'Test bar');
  const host = await queue.create('Host'),
    friend = await queue.member(host.token, { name: 'Friend' });
  await queue.apply(host.token, add('host'), auth(host));
  await queue.apply(host.token, add('friend', 'Meet outside'), auth(friend));
  await queue.apply(
    host.token,
    [{ id: 'note', type: 'patch', itemId: 'host', patch: { note: 'By friend' } }],
    auth(friend),
  );
  await queue.notifications(
    host.token,
    { action: 'subscribe', pushToken: 'ExpoPushToken[friend]' },
    auth(friend),
  );
  await queue.notifications(
    host.token,
    { action: 'subscribe', pushToken: 'ExpoPushToken[host]' },
    auth(host),
  );
  await queue.presence(host.token, { scope: 'member', venueId: 'bar' }, auth(friend));
  assert.ok((await t.run((ctx) => ctx.db.query('pushDeliveries').collect())).length);
  await queue.safety(host.token, { action: 'block', memberId: friend.memberId }, auth(host));
  const mine = await queue.get(host.token, auth(host)),
    theirs = await queue.get(host.token, auth(friend));
  assert.deepEqual(
    mine.metadata.members.map((m) => m.id),
    [host.memberId],
  );
  assert.deepEqual(
    mine.items.map((i) => i.id),
    ['host'],
  );
  assert.equal(mine.items[0].note, '');
  assert.deepEqual(mine.metadata.blockedMemberIds, [friend.memberId]);
  assert.equal(theirs.metadata.members.length, 2);
  assert.deepEqual(theirs.metadata.blockedMemberIds, []);
  assert.equal((await t.run((ctx) => ctx.db.query('pushDeliveries').collect())).length, 0);
  await queue.comeHere(host.token, auth(friend));
  assert.equal((await t.run((ctx) => ctx.db.query('pushDeliveries').collect())).length, 0);
  assert.deepEqual((await queue.get(host.token, auth(host))).metadata.notifications, []);
  await queue.safety(host.token, { action: 'unblock', memberId: friend.memberId }, auth(host));
  assert.equal((await queue.get(host.token, auth(host))).items.length, 2);
});

test('reports are private, bounded, available to viewers and actionable only by operators', async () => {
  const { queue, t } = database();
  const host = await queue.create('Host'),
    friend = await queue.member(host.token, { name: 'Friend' });
  const { viewToken } = await queue.viewShare(host.token, auth(host));
  const report = await t.mutation(groupApi.safety, {
    token: viewToken,
    input: {
      action: 'report',
      target: 'member',
      targetId: friend.memberId,
      reason: 'abuse',
      details: 'Please review',
    },
  });
  assert.ok('reportId' in report);
  const pending = await t.query(internal.moderation.pending, {});
  assert.equal(pending.length, 1);
  assert.equal(pending[0].evidence, 'Friend');
  for (const secret of [host.token, host.memberToken, host.adminToken, viewToken])
    assert.equal(JSON.stringify(pending).includes(secret), false);
  assert.equal(
    JSON.stringify(await queue.get(host.token, auth(friend))).includes('Please review'),
    false,
  );
  await assert.rejects(
    () => queue.safety(viewToken, { action: 'block', memberId: friend.memberId }),
    { status: 403 },
  );
  await assert.rejects(
    () =>
      queue.safety(host.token, { action: 'remove-member', memberId: host.memberId }, auth(friend)),
    { status: 403 },
  );
  await t.mutation(internal.moderation.resolve, {
    reportId: report.reportId,
    resolution: 'suspend',
  });
  await assert.rejects(() => queue.get(host.token, auth(friend)), { status: 403 });
  await assert.rejects(() => queue.apply(host.token, add('blocked'), auth(friend)), {
    status: 403,
  });
  await assert.rejects(() => queue.member(host.token, { name: 'Renamed' }, auth(friend)), {
    status: 403,
  });
  assert.equal((await queue.get(host.token)).metadata.members.length, 1);
  assert.equal((await t.query(internal.moderation.pending, {})).length, 0);
  for (let n = 0; n < 10; n++)
    await queue.safety(
      host.token,
      { action: 'report', target: 'group', targetId: '', reason: 'other' },
      auth(host),
    );
  await assert.rejects(
    () =>
      queue.safety(
        host.token,
        { action: 'report', target: 'group', targetId: '', reason: 'other' },
        auth(host),
      ),
    { status: 429 },
  );
});

test('membership deletion removes linked data, preserves peers and transfers management without old credentials', async () => {
  const { queue, t, seedVenue } = database();
  await seedVenue('bar', 'Test bar');
  const host = await queue.create('Host'),
    friend = await queue.member(host.token, { name: 'Friend' });
  await queue.apply(host.token, add('host'), auth(host));
  await queue.apply(host.token, add('friend'), auth(friend));
  await queue.apply(
    host.token,
    [
      { id: 'host-note', type: 'patch', itemId: 'friend', patch: { note: 'Personal message' } },
      { id: 'host-count', type: 'drink', itemId: 'friend', memberId: host.memberId, delta: 1 },
    ],
    auth(host),
  );
  await queue.safety(
    host.token,
    { action: 'report', target: 'member', targetId: host.memberId, reason: 'other' },
    auth(friend),
  );
  await queue.notifications(
    host.token,
    { action: 'subscribe', pushToken: 'ExpoPushToken[host]' },
    auth(host),
  );
  await queue.presence(host.token, { scope: 'member', venueId: 'bar' }, auth(host));
  assert.deepEqual(await queue.deleteMembership(host.token, auth(host)), { deleted: true });
  assert.deepEqual(await queue.deleteMembership(host.token, auth(host)), { deleted: true });
  const next = await queue.get(host.token, auth(friend));
  assert.equal(next.metadata.adminMemberId, friend.memberId);
  assert.deepEqual(
    next.items.map((i) => i.id),
    ['friend'],
  );
  assert.equal(next.items[0].note, '');
  assert.equal(next.items[0].beerCounts?.[host.memberId], undefined);
  const records = await t.run(async (ctx) => {
    const all: unknown[] = [];
    for (const table of [
      'groups',
      'members',
      'items',
      'rounds',
      'routes',
      'notifications',
      'operations',
      'pushSubscriptions',
      'pushDeliveries',
      'contentReports',
    ] as const)
      all.push(...(await ctx.db.query(table).collect()));
    return JSON.stringify(all);
  });
  assert.equal(records.includes(host.memberId), false);
  assert.equal(records.includes('Personal message'), false);
  assert.equal(records.includes('ExpoPushToken[host]'), false);
  await assert.rejects(() => queue.get(host.token, auth(host)), { status: 403 });
  await assert.rejects(
    () =>
      queue.ratings(
        host.token,
        { action: 'start', venueId: 'bar', venueName: 'Test bar' },
        { adminToken: host.adminToken },
      ),
    { status: 403 },
  );
  await queue.ratings(
    host.token,
    { action: 'start', venueId: 'bar', venueName: 'Test bar' },
    auth(friend),
  );
  await queue.deleteMembership(host.token, auth(friend));
  await assert.rejects(() => queue.get(host.token), { status: 404 });
  for (const table of [
    'groups',
    'members',
    'items',
    'rounds',
    'routes',
    'notifications',
    'operations',
    'pushSubscriptions',
    'pushDeliveries',
    'contentReports',
  ] as const)
    assert.equal((await t.run((ctx) => ctx.db.query(table).collect())).length, 0, table);
});

test('removed members cannot stall ratings or re-enter payment turns when a friend joins', async () => {
  const { queue } = database();
  const host = await queue.create('Host');
  const removed = await queue.member(host.token, { name: 'Removed' });
  const friend = await queue.member(host.token, { name: 'Friend' });
  await queue.ratings(
    host.token,
    { action: 'start', venueId: 'bar', venueName: 'Bar' },
    auth(host),
  );
  const roundId = (await queue.get(host.token, auth(host))).metadata.currentRoundId!;
  await queue.ratings(host.token, { action: 'vote', roundId, score: 4 }, auth(host));
  await queue.ratings(host.token, { action: 'vote', roundId, score: 1 }, auth(removed));
  await queue.safety(
    host.token,
    { action: 'remove-member', memberId: removed.memberId },
    auth(host),
  );
  await queue.ratings(host.token, { action: 'vote', roundId, score: 5 }, auth(friend));
  let snapshot = await queue.get(host.token, auth(host));
  assert.equal(snapshot.metadata.rounds[0].status, 'revealed');
  assert.deepEqual(
    snapshot.metadata.rounds[0].ratings!.map((rating) => rating.score).sort(),
    [4, 5],
  );
  assert.deepEqual(
    snapshot.metadata.rounds[0].eligibleMemberIds.sort(),
    [host.memberId, friend.memberId].sort(),
  );
  await queue.ratings(
    host.token,
    { action: 'start', venueId: 'bar', venueName: 'Bar' },
    auth(host),
  );
  snapshot = await queue.get(host.token, auth(host));
  assert.equal(snapshot.metadata.rounds[1].eligibleMemberIds.includes(removed.memberId), false);
  await queue.paymentRounds(host.token, { action: 'start' }, auth(host));
  const newcomer = await queue.member(host.token, { name: 'Newcomer' });
  snapshot = await queue.get(host.token, auth(host));
  assert.deepEqual(
    snapshot.metadata.paymentRounds!.order.slice().sort(),
    [host.memberId, friend.memberId, newcomer.memberId].sort(),
  );
});

test('suspending the last missing voter reveals an existing rating round immediately', async () => {
  const { queue } = database();
  const host = await queue.create('Host');
  const friend = await queue.member(host.token, { name: 'Friend' });
  await queue.ratings(
    host.token,
    { action: 'start', venueId: 'bar', venueName: 'Bar' },
    auth(host),
  );
  const roundId = (await queue.get(host.token, auth(host))).metadata.currentRoundId!;
  await queue.ratings(host.token, { action: 'vote', roundId, score: 4 }, auth(host));
  await queue.safety(
    host.token,
    { action: 'remove-member', memberId: friend.memberId },
    auth(host),
  );
  assert.equal((await queue.get(host.token, auth(host))).metadata.rounds[0].status, 'revealed');
  await assert.rejects(
    () => queue.paymentRounds(host.token, { action: 'start' }, auth(host)),
    /At least two/,
  );
});

test('blocking the next payer cannot substitute a visible member or record an unseen payment', async () => {
  const { queue } = database();
  const host = await queue.create('Host');
  await queue.member(host.token, { name: 'Friend' });
  await queue.paymentRounds(host.token, { action: 'start' }, auth(host));
  const state = (await queue.get(host.token, auth(host))).metadata.paymentRounds!;
  const nextId = state.order[state.nextIndex];
  // Choose the other member as the observer regardless of shuffled order.
  const observer =
    nextId === host.memberId ? await queue.member(host.token, { name: 'Observer' }) : host;
  await queue.safety(host.token, { action: 'block', memberId: nextId }, auth(observer));
  const hidden = (await queue.get(host.token, auth(observer))).metadata.paymentRounds!;
  assert.equal(hidden.nextIndex, -1);
  assert.equal(hidden.order.includes(nextId), false);
  await assert.rejects(
    () =>
      queue.paymentRounds(
        host.token,
        { action: 'paid', id: 'payment', expectedVersion: hidden.version },
        auth(observer),
      ),
    { status: 403 },
  );
  assert.equal(
    (await queue.get(host.token, auth(host))).metadata.paymentRounds!.version,
    state.version,
  );
  await queue.safety(host.token, { action: 'unblock', memberId: nextId }, auth(observer));
  const visible = (await queue.get(host.token, auth(observer))).metadata.paymentRounds!;
  assert.equal(visible.order[visible.nextIndex], nextId);
  await queue.paymentRounds(
    host.token,
    { action: 'paid', id: 'payment', expectedVersion: visible.version },
    auth(observer),
  );
  await queue.safety(host.token, { action: 'block', memberId: nextId }, auth(observer));
  const paid = (await queue.get(host.token, auth(observer))).metadata.paymentRounds!;
  assert.equal(paid.lastPayment, undefined);
  await assert.rejects(
    () =>
      queue.paymentRounds(
        host.token,
        { action: 'undo', id: 'payment', expectedVersion: paid.version },
        auth(observer),
      ),
    { status: 403 },
  );
});
