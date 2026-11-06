import test from 'node:test';
import { groupApi } from './group-harness';
import assert from 'node:assert/strict';
import { database } from './convex-fixture';

test('a committed join with a lost response retries as one usable membership', async () => {
  const { queue, t } = database();
  const host = await queue.create('Host');
  const prepared = await t.mutation(groupApi.prepareJoin, { token: host.token });
  assert.equal((await queue.get(host.token)).metadata.members.length, 1);
  const request = { token: host.token, input: { name: 'Guest', joinToken: prepared.joinToken } };
  await assert.rejects(async () => {
    await t.mutation(groupApi.member, request);
    throw new TypeError('Response was lost after commit');
  }, /Response was lost/);
  const guest = await t.mutation(groupApi.member, request);
  assert.equal(guest.memberToken, prepared.joinToken);
  assert.equal(guest.snapshot.memberId, guest.memberId);
  assert.deepEqual(
    guest.snapshot.metadata.members.map((member: { name: string }) => member.name),
    ['Host', 'Guest'],
  );
  const auth = { memberToken: guest.memberToken };
  const renamed = await queue.member(host.token, { name: 'Recovered guest' }, auth);
  assert.equal(renamed.memberId, guest.memberId);
  assert.equal((await queue.get(host.token, auth)).metadata.members.length, 2);
  const payments = await queue.paymentRounds(host.token, { action: 'start' }, auth);
  assert.deepEqual(
    new Set(payments.metadata.paymentRounds!.order),
    new Set([host.memberId, guest.memberId]),
  );
  const ratings = await queue.ratings(
    host.token,
    { action: 'start', venueId: 'bar', venueName: 'Bar' },
    { memberToken: host.memberToken, adminToken: host.adminToken },
  );
  assert.deepEqual(
    ratings.metadata.rounds[0].eligibleMemberIds.sort(),
    [host.memberId, guest.memberId].sort(),
  );
});

test('prepared joins cannot be forged or replayed in another group and never expose signing secrets', async () => {
  const { queue, t } = database();
  const host = await queue.create('Host');
  const other = await queue.create('Other');
  const { joinToken } = await queue.prepareJoin(host.token);
  const parts = joinToken.split('.');
  parts[2] = (parts[2].startsWith('A') ? 'B' : 'A') + parts[2].slice(1);
  const forged = parts.join('.');
  await assert.rejects(() => queue.member(host.token, { name: 'Guest', joinToken: forged }), {
    status: 409,
  });
  await assert.rejects(() => queue.member(other.token, { name: 'Guest', joinToken }), {
    status: 409,
  });
  await assert.rejects(
    () => queue.member(host.token, { name: 'Guest', joinToken: 'public-installation-id' }),
    { status: 400 },
  );
  const view = await queue.viewShare(host.token, { memberToken: host.memberToken });
  await assert.rejects(() => queue.prepareJoin(view.viewToken), { status: 403 });
  const guest = await queue.member(host.token, { name: 'Guest', joinToken });
  const stored = await t.run((ctx) => ctx.db.query('groups').collect());
  const secret = stored.find((group) => group.key === host.snapshot.metadata.notificationGroupId)!
    .metadata.joinSecret;
  assert.equal(typeof secret, 'string');
  for (const snapshot of [
    await queue.get(host.token),
    await queue.get(view.viewToken),
    guest.snapshot,
  ]) {
    const visible = JSON.stringify(snapshot);
    assert.equal(visible.includes('joinSecret'), false);
    assert.equal(visible.includes(secret), false);
    assert.equal(visible.includes(joinToken), false);
  }
});

test('deletion revokes prepared credential replay while other committed joins still recover', async () => {
  const { queue } = database();
  const host = await queue.create('Host');
  const deletedJoin = await queue.prepareJoin(host.token);
  const deleted = await queue.member(host.token, { name: 'Deleted', ...deletedJoin });
  const retainedJoin = await queue.prepareJoin(host.token);
  const retained = await queue.member(host.token, { name: 'Retained', ...retainedJoin });
  const interruptedPreparation = await queue.prepareJoin(host.token);
  await queue.deleteMembership(host.token, { memberToken: deleted.memberToken });
  await assert.rejects(() => queue.member(host.token, { name: 'Deleted again', ...deletedJoin }), {
    status: 409,
  });
  await assert.rejects(
    () => queue.member(host.token, { name: 'Prepared before deletion', ...interruptedPreparation }),
    { status: 409 },
  );
  const recovered = await queue.member(host.token, { name: 'Retained', ...retainedJoin });
  assert.equal(recovered.memberId, retained.memberId);
  const freshJoin = await queue.prepareJoin(host.token);
  const fresh = await queue.member(host.token, { name: 'New guest', ...freshJoin });
  assert.notEqual(fresh.memberId, deleted.memberId);
  assert.equal(fresh.snapshot.metadata.members.length, 3);
});

test('a suspended member cannot recover through its original prepared join token', async () => {
  const { queue } = database();
  const host = await queue.create('Host');
  const prepared = await queue.prepareJoin(host.token);
  const guest = await queue.member(host.token, { name: 'Guest', ...prepared });
  await queue.safety(
    host.token,
    { action: 'remove-member', memberId: guest.memberId },
    { memberToken: host.memberToken, adminToken: host.adminToken },
  );
  await assert.rejects(() => queue.member(host.token, { name: 'Guest', ...prepared }), {
    status: 403,
  });
  await assert.rejects(
    () => queue.member(host.token, { name: 'Guest' }, { memberToken: guest.memberToken }),
    { status: 403 },
  );
});

test('deleting an uncommitted preparation prevents its later replay', async () => {
  const { queue } = database();
  const host = await queue.create('Host');
  const prepared = await queue.prepareJoin(host.token);
  const auth = { memberToken: prepared.joinToken };
  assert.deepEqual(await queue.deleteMembership(host.token, auth), { deleted: true });
  assert.deepEqual(await queue.deleteMembership(host.token, auth), { deleted: true });
  await assert.rejects(() => queue.member(host.token, { name: 'Abandoned', ...prepared }), {
    status: 409,
  });
  assert.equal((await queue.get(host.token)).metadata.members.length, 1);
});
