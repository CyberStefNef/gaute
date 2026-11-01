import test from 'node:test';
import assert from 'node:assert/strict';
import { database } from './convex-fixture';
import { ensurePerson } from '../convex/personIdentity';
import { exportPersonPage } from '../convex/personalData';
import { collectPersonalExport } from '../src/lib/personal-data-export';

test('guest data export pages only owned records and never returns grants, token hashes or another member’s private vote', async () => {
  const { t, queue } = database();
  const [owner, other] = await t.run(async (ctx) =>
    Promise.all(['export-owner', 'export-other'].map((id) => ensurePerson(ctx, id))),
  );
  const group = await queue.create('Owner'),
    peer = await queue.member(group.token, { name: 'Other' });
  await t.run(async (ctx) => {
    const person = (await ctx.db.get(owner))!;
    const { SharedQueue } = await import('../convex/model');
    await new SharedQueue(ctx).linkPerson(group.token, group.memberToken, person);
    await ctx.db.insert('friendInvites', {
      ownerId: owner,
      tokenHash: 'DO-NOT-EXPORT-HASH',
      createdAt: 1,
      expiresAt: 2,
    });
    await ctx.db.insert('friendInvites', {
      ownerId: other,
      tokenHash: 'OTHER-INVITE',
      createdAt: 1,
      expiresAt: 2,
    });
    await ctx.db.insert('calendarConnections', {
      ownerId: owner,
      provider: 'google',
      calendarId: 'PRIVATE-PROVIDER-ID',
      credential: 'DO-NOT-EXPORT-GRANT',
      state: 'connected',
      generation: 1,
      createdAt: 1,
      updatedAt: 1,
    });
    const link = await ctx.db
      .query('personGroupLinks')
      .withIndex('person', (q) => q.eq('personId', owner))
      .unique();
    await ctx.db.insert('rounds', {
      groupId: link!.groupId,
      key: 'private-vote',
      value: {
        id: 'private-vote',
        venueName: 'Venue',
        scores: { [group.memberId]: 3, [peer.memberId]: 'OTHER-PRIVATE-SCORE' },
      },
    });
  });
  const read = (section: Parameters<typeof exportPersonPage>[2], cursor: string | null = null) =>
    t.run(async (ctx) =>
      exportPersonPage(ctx, (await ctx.db.get(owner))!, section, { numItems: 1, cursor }),
    );
  const invites = await read('friend-invitations');
  assert.equal(invites.page.length, 1);
  assert.equal((await read('calendar')).page.length, 1);
  const raw = await collectPersonalExport(
    (section, cursor) => read(section, cursor),
    {},
    () => {},
  );
  assert.ok(raw.includes('"score": 3'));
  for (const secret of [
    'DO-NOT-EXPORT',
    'OTHER-INVITE',
    'OTHER-PRIVATE-SCORE',
    'PRIVATE-PROVIDER-ID',
    group.memberToken,
    group.adminToken,
    group.token,
  ])
    assert.equal(raw.includes(secret!), false, secret);
});
test('export collector follows every page and rejects a repeated cursor without saving a partial result', async () => {
  const exportText = await collectPersonalExport(
    async (section, cursor) =>
      section === 'visits'
        ? cursor === null
          ? { page: [1, 2], isDone: false, continueCursor: 'next' }
          : { page: [3], isDone: true, continueCursor: '' }
        : { page: [], isDone: true, continueCursor: '' },
    { privatePlan: [] },
    () => {},
  );
  assert.deepEqual(JSON.parse(exportText).sections.visits.records, [1, 2, 3]);
  await assert.rejects(
    collectPersonalExport(
      async () => ({ page: [], isDone: false, continueCursor: 'loop' }),
      {},
      () => {},
    ),
    /No partial export was saved/,
  );
});
