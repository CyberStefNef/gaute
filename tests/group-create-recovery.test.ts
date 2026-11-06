import test from 'node:test';
import { groupApi } from './group-harness';
import assert from 'node:assert/strict';
import { database } from './convex-fixture';
import { internal } from '../convex/_generated/api';

test('a committed group creation with a lost response recovers the same group and creator', async () => {
  const { queue, t } = database();
  const preparation = await t.mutation(groupApi.prepareCreate, {});
  assert.deepEqual(await t.run((ctx) => ctx.db.query('groups').collect()), []);
  const request = { name: 'Host', preparation };
  await assert.rejects(async () => {
    await t.mutation(groupApi.create, request);
    throw new TypeError('Response lost after creation committed');
  }, /Response lost/);
  const [recovered, repeated] = await Promise.all([
    t.mutation(groupApi.create, request),
    t.mutation(groupApi.create, request),
  ]);
  assert.deepEqual(recovered, repeated);
  assert.equal(recovered.token, preparation.token);
  assert.equal(recovered.memberToken, preparation.memberToken);
  assert.equal(recovered.adminToken, preparation.adminToken);
  assert.equal(recovered.snapshot.memberId, recovered.memberId);
  assert.equal(recovered.snapshot.metadata.adminMemberId, recovered.memberId);
  assert.equal((await t.run((ctx) => ctx.db.query('groups').collect())).length, 1);
  assert.equal((await t.run((ctx) => ctx.db.query('members').collect())).length, 1);
  const peer = await queue.member(recovered.token, { name: 'Guest' });
  const ratings = await queue.ratings(
    recovered.token,
    { action: 'start', venueId: 'bar', venueName: 'Bar' },
    preparation,
  );
  assert.deepEqual(
    new Set(ratings.metadata.rounds[0].eligibleMemberIds),
    new Set([recovered.memberId, peer.memberId]),
  );
  const receipt = (await t.run((ctx) => ctx.db.query('groupCreations').collect()))[0];
  assert.equal(receipt.status, 'created');
  const serialized = JSON.stringify(receipt);
  for (const secret of Object.values(preparation) as string[])
    assert.equal(serialized.includes(secret), false);
  assert.equal(serialized.includes('Host'), false);
  assert.equal(JSON.stringify(recovered.snapshot).includes('groupCreations'), false);
});

for (const committed of [false, true]) {
  test(`deleting ${committed ? 'a creation whose response was lost' : 'an uncommitted preparation'} prevents replay`, async () => {
    const { queue, t } = database();
    const preparation = await queue.prepareCreate();
    if (committed) await queue.create('Private creator', preparation);
    await assert.rejects(() => queue.deleteMembership(preparation.token, {}), { status: 403 });
    const stranger = await queue.prepareCreate();
    assert.deepEqual(
      await queue.deleteMembership(preparation.token, { memberToken: stranger.memberToken }),
      { deleted: true },
    );
    assert.equal((await t.run((ctx) => ctx.db.query('groupCreations').collect())).length, 2);
    assert.deepEqual(await queue.deleteMembership(preparation.token, preparation), {
      deleted: true,
    });
    assert.deepEqual(await queue.deleteMembership(preparation.token, preparation), {
      deleted: true,
    });
    await assert.rejects(() => queue.create('Restored creator', preparation), { status: 409 });
    assert.deepEqual(await t.run((ctx) => ctx.db.query('groups').collect()), []);
    assert.deepEqual(await t.run((ctx) => ctx.db.query('members').collect()), []);
    assert.equal((await t.run((ctx) => ctx.db.query('groupCreations').collect())).length, 1);
    await queue.deleteMembership(stranger.token, stranger);
    assert.deepEqual(await t.run((ctx) => ctx.db.query('groupCreations').collect()), []);
  });
}

test('creator deletion with surviving peers revokes creation recovery without deleting their group', async () => {
  const { queue, t } = database();
  const preparation = await queue.prepareCreate();
  const host = await queue.create('Host', preparation);
  const peer = await queue.member(host.token, { name: 'Guest' });
  await queue.deleteMembership(host.token, preparation);
  await assert.rejects(() => queue.create('Host again', preparation), { status: 409 });
  const snapshot = await queue.get(host.token, { memberToken: peer.memberToken });
  assert.deepEqual(
    snapshot.metadata.members.map((member) => member.id),
    [peer.memberId],
  );
  assert.deepEqual(await t.run((ctx) => ctx.db.query('groupCreations').collect()), []);
  assert.equal((await t.run((ctx) => ctx.db.query('groups').collect())).length, 1);
});

test('prepared creation requires matching credentials and cannot mint an unprepared group', async () => {
  const { queue, t } = database();
  const preparation = await queue.prepareCreate();
  const other = await queue.prepareCreate();
  for (const credentials of [
    { ...preparation, memberToken: other.memberToken },
    { ...preparation, adminToken: other.adminToken },
  ])
    await assert.rejects(() => queue.create('Host', credentials), { status: 403 });
  await assert.rejects(() => queue.create('Host', { ...preparation, token: 'a'.repeat(43) }), {
    status: 409,
  });
  await assert.rejects(() => queue.create('Host', { token: preparation.token }), { status: 400 });
  assert.deepEqual(await t.run((ctx) => ctx.db.query('groups').collect()), []);
  const created = await queue.create('Host', preparation);
  assert.equal(created.snapshot.metadata.members.length, 1);
});

test('expiry removes only abandoned preparations and cannot expire a committed creation', async () => {
  const { queue, t } = database();
  const expired = await queue.prepareCreate();
  const committed = await queue.prepareCreate();
  const live = await queue.prepareCreate();
  const created = await queue.create('Host', committed);
  const now = Date.now();
  await t.run(async (ctx) => {
    const receipts = await ctx.db.query('groupCreations').collect();
    for (const receipt of receipts.slice(0, 2))
      await ctx.db.patch(receipt._id, { expiresAt: now - 1 });
  });
  await assert.rejects(() => queue.create('Expired', expired), { status: 409 });
  assert.equal(await t.mutation(internal.groups.expireCreations, {}), 1);
  assert.equal((await t.run((ctx) => ctx.db.query('groupCreations').collect())).length, 2);
  assert.equal((await queue.create('Host', committed)).memberId, created.memberId);
  assert.equal((await queue.create('Fresh', live)).snapshot.metadata.members.length, 1);
});

test('creation recovery cannot restore a suspended creator', async () => {
  const { queue } = database();
  const preparation = await queue.prepareCreate();
  const host = await queue.create('Host', preparation);
  const peer = await queue.member(host.token, { name: 'Guest' });
  await queue.safety(
    host.token,
    { action: 'remove-member', memberId: host.memberId },
    { memberToken: peer.memberToken, adminToken: host.adminToken },
  );
  await assert.rejects(() => queue.create('Host', preparation), { status: 403 });
});
