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
test('admin departure requires a current successor and retires the former creator authority', async () => {
  const { queue: q, host, peer, auth, other } = await fixture();
  for (const nextAdminMemberId of [undefined, host.memberId, 'missing-member'])
    await assert.rejects(
      q.lifecycle(host.token, { action: 'leave', eveningRevision: 1, nextAdminMemberId }, auth),
      /next admin/,
    );
  assert.equal((await q.get(host.token, auth)).metadata!.leftTonight, false);
  await assert.rejects(
    q.lifecycle(
      host.token,
      { action: 'leave', eveningRevision: 1, nextAdminMemberId: host.memberId },
      other,
    ),
    /Only the group admin/,
  );
  await q.lifecycle(
    host.token,
    { action: 'leave', eveningRevision: 1, nextAdminMemberId: peer.memberId },
    auth,
  );
  await assert.rejects(
    q.lifecycle(
      host.token,
      { action: 'end', eveningRevision: 1 },
      { ...auth, adminToken: host.adminToken },
    ),
    /admin/,
  );
  await assert.rejects(
    q.safety(
      host.token,
      { action: 'remove-member', memberId: peer.memberId },
      { ...auth, adminToken: host.adminToken },
    ),
    /creator|admin|left tonight/,
  );
  const saved = await q.lifecycle(
    host.token,
    { action: 'save', name: 'New admin crew', eveningRevision: 1 },
    other,
  );
  assert.equal(saved.metadata!.adminMemberId, peer.memberId);
  await q.lifecycle(host.token, { action: 'end', eveningRevision: 1 }, other);
});
test('a successor who left or was removed cannot receive admin rights; a solo admin can still leave', async () => {
  const { queue: q, host, peer, auth, other } = await fixture();
  await q.lifecycle(host.token, { action: 'leave', eveningRevision: 1 }, other);
  await assert.rejects(
    q.lifecycle(
      host.token,
      { action: 'leave', eveningRevision: 1, nextAdminMemberId: peer.memberId },
      auth,
    ),
    /next admin/,
  );
  await q.safety(host.token, { action: 'remove-member', memberId: peer.memberId }, auth);
  await assert.rejects(
    q.lifecycle(
      host.token,
      { action: 'leave', eveningRevision: 1, nextAdminMemberId: peer.memberId },
      auth,
    ),
    /next admin/,
  );
  const left = await q.lifecycle(host.token, { action: 'leave', eveningRevision: 1 }, auth);
  assert.equal(left.metadata!.leftTonight, true);
  assert.equal(left.metadata!.adminMemberId, host.memberId);
});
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
test('only admin ends the evening; saved crew, stops and private scores survive without disclosure', async () => {
  const { queue: q, host, peer, auth, other } = await fixture();
  await assert.rejects(
    q.lifecycle(host.token, { action: 'save', name: 'Crew', eveningRevision: 1 }, other),
    /creator|admin/,
  );
  const saved = await q.lifecycle(
    host.token,
    { action: 'save', name: 'Friday crew', eveningRevision: 1 },
    auth,
  );
  assert.equal(saved.metadata!.name, 'Friday crew');
  assert.equal(saved.metadata!.saved, true);
  await assert.rejects(
    q.lifecycle(host.token, { action: 'end', eveningRevision: 1 }, other),
    /admin/,
  );
  const voting = await q.ratings(
    host.token,
    { action: 'start', venueId: 'bar', venueName: 'Bar' },
    auth,
  );
  await q.ratings(
    host.token,
    { action: 'vote', roundId: voting.metadata!.rounds[0].id, score: 4 },
    auth,
  );
  await q.presence(host.token, { scope: 'member', venueId: 'bar' }, other);
  const ended = await q.lifecycle(host.token, { action: 'end', eveningRevision: 1 }, auth);
  assert.ok(ended.metadata!.eveningClosedAt);
  assert.equal(ended.items.length, 1);
  assert.equal(ended.metadata!.members.length, 2);
  assert.ok(
    ended.metadata!.members.every((m) => m.leftTonight && !m.checkedInVenueId && !m.travel),
  );
  assert.equal(ended.metadata!.rounds[0].status, 'closed');
  assert.equal(ended.metadata!.rounds[0].ratings, undefined);
  assert.equal((await q.get(host.token, other)).metadata!.rounds[0].myScore, undefined);
  assert.equal((await q.get(host.token, auth)).metadata!.rounds[0].myScore, 4);
  await assert.rejects(q.presence(host.token, { scope: 'member', venueId: 'bar' }, auth), /ended/);
  await assert.rejects(
    q.apply(host.token, [{ id: 'late-edit', type: 'remove', itemId: item.id }], other),
    /ended/,
  );
  await assert.rejects(q.member(host.token, { name: 'Late' }), /ended/);
  assert.equal(
    (await q.lifecycle(host.token, { action: 'end', eveningRevision: 1 }, auth)).revision,
    ended.revision,
  );
  assert.equal(ended.metadata!.adminMemberId, host.memberId);
  assert.ok(peer.memberId);
});
test('admin can leave without closing the group; rejoining fences delayed actions and skips departed payers', async () => {
  const { queue: q, host, peer, auth, other } = await fixture();
  await q.paymentRounds(host.token, { action: 'start' }, auth);
  await q.presence(host.token, { scope: 'member', venueId: 'bar' }, auth);
  const left = await q.lifecycle(
    host.token,
    { action: 'leave', eveningRevision: 1, nextAdminMemberId: peer.memberId },
    auth,
  );
  assert.equal(left.metadata!.adminMemberId, peer.memberId);
  assert.equal(left.metadata!.eveningClosedAt, undefined);
  assert.equal(left.metadata!.leftTonight, true);
  assert.equal(left.metadata!.participationRevision, 2);
  assert.deepEqual(left.metadata!.paymentRounds!.order, [peer.memberId]);
  await assert.rejects(
    q.apply(host.token, [{ id: 'left-edit', type: 'remove', itemId: item.id }], auth),
    /left tonight/,
  );
  await q.apply(
    host.token,
    [{ id: 'peer-note', type: 'patch', itemId: item.id, patch: { note: 'Still here' } }],
    other,
  );
  const joined = await q.lifecycle(
    host.token,
    { action: 'join', eveningRevision: 1 },
    { ...auth, participationRevision: 2 },
  );
  assert.equal(joined.metadata!.participationRevision, 3);
  assert.equal(joined.metadata!.leftTonight, false);
  await assert.rejects(
    q.lifecycle(host.token, { action: 'leave', eveningRevision: 1 }, auth),
    /participation changed/,
  );
  await q.lifecycle(
    host.token,
    { action: 'leave', eveningRevision: 1 },
    { ...auth, participationRevision: 3 },
  );
  await assert.rejects(
    q.lifecycle(
      host.token,
      { action: 'join', eveningRevision: 1 },
      { ...auth, participationRevision: 2 },
    ),
    /participation changed/,
  );
  await q.lifecycle(host.token, { action: 'end', eveningRevision: 1 }, other);
});
test('start is idempotent, resets evening counts, retains named crew, and requires others to opt in', async () => {
  const { queue: q, host, auth, other } = await fixture();
  await q.lifecycle(host.token, { action: 'save', name: 'Regulars', eveningRevision: 1 }, auth);
  await q.apply(
    host.token,
    [
      { id: 'done', type: 'patch', itemId: item.id, patch: { done: true } },
      { id: 'drink', type: 'drink', itemId: item.id, memberId: host.memberId, delta: 1 },
    ],
    auth,
  );
  const round = await q.ratings(
    host.token,
    { action: 'start', venueId: 'bar', venueName: 'Bar' },
    auth,
  );
  await q.lifecycle(host.token, { action: 'end', eveningRevision: 1 }, auth);
  await assert.rejects(
    q.lifecycle(
      host.token,
      { action: 'start', eveningRevision: 1, operationId: 'new-night' },
      other,
    ),
    /admin/,
  );
  const started = await q.lifecycle(
    host.token,
    { action: 'start', eveningRevision: 1, operationId: 'new-night' },
    auth,
  );
  assert.equal(started.metadata!.eveningRevision, 2);
  assert.equal(started.metadata!.name, 'Regulars');
  assert.equal(started.metadata!.leftTonight, false);
  assert.equal(started.items[0].done, false);
  assert.deepEqual(started.items[0].beerCounts, {});
  assert.equal(
    (
      await q.lifecycle(
        host.token,
        { action: 'start', eveningRevision: 1, operationId: 'new-night' },
        auth,
      )
    ).revision,
    started.revision,
  );
  const current = {
    ...auth,
    eveningRevision: 2,
    participationRevision: started.metadata!.participationRevision,
  };
  await assert.rejects(
    q.apply(host.token, [{ id: 'old-envelope', type: 'remove', itemId: item.id }], auth),
    /earlier evening/,
  );
  await assert.rejects(
    q.apply(host.token, [{ id: 'old-operation', type: 'remove', itemId: item.id }], current),
    /earlier evening/,
  );
  await assert.rejects(
    q.ratings(host.token, { action: 'reveal', roundId: round.metadata!.rounds[0].id }, current),
    /ended evening/,
  );
  await q.apply(
    host.token,
    [
      {
        id: 'new-op',
        type: 'patch',
        itemId: item.id,
        patch: { note: 'New evening' },
        eveningRevision: 2,
        participationRevision: current.participationRevision,
      },
    ],
    current,
  );
  const peerState = await q.get(host.token, other);
  assert.equal(peerState.metadata!.leftTonight, true);
  await q.lifecycle(
    host.token,
    { action: 'join', eveningRevision: 2 },
    {
      ...other,
      eveningRevision: 2,
      participationRevision: peerState.metadata!.participationRevision,
    },
  );
});
test('group alert delivery is fenced after leaving, rejoining and ending', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const { queue: q, t, host, peer, auth, other } = await fixture();
  const pushToken = 'ExpoPushToken[aaaaaaaaaaaaaaaaaaaaaa]';
  await q.notifications(host.token, { action: 'subscribe', pushToken }, other);
  await q.presence(host.token, { scope: 'member', venueId: 'bar' }, auth);
  const [job] = await t.run((ctx) => ctx.db.query('pushDeliveries').collect());
  assert.ok(await t.query(internal.push.pending, { id: job._id }));
  await q.lifecycle(
    host.token,
    { action: 'leave', eveningRevision: 1, nextAdminMemberId: peer.memberId },
    auth,
  );
  assert.equal(await t.query(internal.push.pending, { id: job._id }), null);
  await q.lifecycle(
    host.token,
    { action: 'join', eveningRevision: 1 },
    { ...auth, participationRevision: 2 },
  );
  assert.equal(await t.query(internal.push.pending, { id: job._id }), null);
  await q.presence(
    host.token,
    { scope: 'member', venueId: 'bar' },
    { ...auth, participationRevision: 3 },
  );
  const jobs = await t.run((ctx) => ctx.db.query('pushDeliveries').collect());
  const latest = jobs.at(-1)!;
  assert.ok(await t.query(internal.push.pending, { id: latest._id }));
  await q.lifecycle(host.token, { action: 'end', eveningRevision: 1 }, other);
  assert.equal(await t.query(internal.push.pending, { id: latest._id }), null);
});
