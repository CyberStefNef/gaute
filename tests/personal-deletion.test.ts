import test from 'node:test';
import assert from 'node:assert/strict';
import { database } from './convex-fixture';
import { ensurePerson } from '../convex/personIdentity';
import { advanceDeletion } from '../convex/personalDeletion';
import { SharedQueue } from '../convex/model';

async function fixture() {
  const f = database();
  const [owner, other] = await f.t.run((ctx) =>
    Promise.all(['erase-owner', 'erase-other'].map((id) => ensurePerson(ctx, id))),
  );
  const job = await f.t.run(async (ctx) => {
    await ctx.db.patch(owner, { deletedAt: Date.now(), displayName: '' });
    return ctx.db.insert('personDeletions', {
      personId: owner,
      operationId: 'deletion-test-operation',
      receipt: 'r'.repeat(43),
      state: 'pending',
      phase: 'events',
      cursor: null,
      collection: 0,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      nextAt: Date.now(),
      attempts: 0,
    });
  });
  const revoked: string[] = [];
  const step = () =>
    f.t.run(async (ctx) =>
      advanceDeletion(ctx, (await ctx.db.get(job))!, async (authUserId) => {
        revoked.push(authUserId);
        return true;
      }),
    );
  return { ...f, owner, other, job, step, revoked };
}
test('deletion resumes in bounded phases, cancels and redacts owned events, rejects retired capabilities and erases only its owner', async () => {
  const { t, queue, owner, other, job, step, revoked } = await fixture();
  const group = await queue.create('Owner'),
    peer = await queue.member(group.token, { name: 'Remaining member' });
  await t.run(async (ctx) => {
    await new SharedQueue(ctx).linkPerson(
      group.token,
      group.memberToken,
      (await ctx.db.get(owner))!,
    );
    await ctx.db.insert('personBlocks', {
      ownerId: owner,
      otherId: other,
      label: 'Other name',
      createdAt: 1,
    });
    await ctx.db.insert('personBlocks', {
      ownerId: other,
      otherId: owner,
      label: 'Deleted name',
      createdAt: 1,
    });
    const event = await ctx.db.insert('privateEvents', {
      ownerId: owner,
      operationId: 'event-op',
      inputHash: 'hash',
      title: 'Private title',
      note: 'Private note',
      when: { kind: 'date', date: '2026-11-01', timeZone: 'Europe/Oslo' },
      state: 'confirmed',
      revision: 1,
      scheduleRevision: 1,
      audienceRevision: 1,
      endsAt: Date.now() + 86_400_000,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    for (const id of [owner, other])
      await ctx.db.insert('eventMembers', {
        eventId: event,
        personId: id,
        state: 'active',
        response: 'in',
        respondedSchedule: 1,
        audienceConsent: 1,
        joinedAt: Date.now(),
        endsAt: Date.now() + 86_400_000,
      });
  });
  await assert.rejects(
    queue.get(group.token, { memberToken: group.memberToken }),
    /identity is unavailable/,
  );
  await assert.rejects(
    queue.presence(
      group.token,
      { scope: 'member', venueId: null },
      { memberToken: group.memberToken },
    ),
    /identity is unavailable/,
  );
  for (let i = 0; i < 100; i++) {
    const state = await t.run((ctx) => ctx.db.get(job));
    if (state?.state === 'complete') break;
    await step();
  }
  assert.equal((await t.run((ctx) => ctx.db.get(job)))?.state, 'complete');
  assert.deepEqual(revoked, ['erase-owner']);
  const events = await t.run((ctx) => ctx.db.query('privateEvents').collect());
  assert.equal(events[0].state, 'cancelled');
  assert.equal(events[0].title, 'Cancelled event');
  assert.equal(events[0].note, '');
  assert.deepEqual(
    (await t.run((ctx) => ctx.db.query('eventMembers').collect())).map((row) => row.personId),
    [other],
  );
  assert.deepEqual(await t.run((ctx) => ctx.db.query('personBlocks').collect()), []);
  const remaining = await queue.get(group.token, { memberToken: peer.memberToken });
  assert.equal(remaining.metadata.members.length, 1);
  assert.equal(remaining.metadata.members[0].name, 'Remaining member');
  assert.ok(await t.run((ctx) => ctx.db.get(other)));
  assert.deepEqual(
    (await t.run((ctx) => ctx.db.query('personAuthBindings').collect())).map((row) => row.personId),
    [other],
  );
  // An old successful callback cannot create a replacement identity for the
  // deleted auth user: the auth component revokes/deletes it before unbinding.
  assert.equal((await t.run((ctx) => ctx.db.get(owner)))?.displayName, '');
});
test('managed-calendar removal retains the credential and receipt until acknowledged cleanup and its late-write horizon', async () => {
  const { t, owner, job, step } = await fixture();
  const connection = await t.run(async (ctx) => {
    await ctx.db.patch(job, { phase: 'calendar-drain' });
    const id = await ctx.db.insert('calendarConnections', {
      ownerId: owner,
      provider: 'google',
      calendarId: 'owned-calendar',
      credential: 'sealed-test-only',
      state: 'connected',
      generation: 1,
      createdAt: 1,
      updatedAt: 1,
    });
    await ctx.db.insert('calendarEntries', {
      connectionId: id,
      uid: 'managed-event',
      revision: 1,
      desired: null,
      state: 'synced',
      attempts: 0,
      nextAttemptAt: 0,
      reconcileAt: 0,
      retireAt: Date.now() + 86_400_000,
      appliedRevision: 1,
    });
    return id;
  });
  await step();
  await step();
  assert.equal((await t.run((ctx) => ctx.db.get(job)))?.phase, 'calendar-wait');
  await step();
  assert.equal((await t.run((ctx) => ctx.db.get(job)))?.state, 'pending');
  assert.equal((await t.run((ctx) => ctx.db.get(connection)))?.credential, 'sealed-test-only');
  await t.run(async (ctx) => {
    const entry = (await ctx.db.query('calendarEntries').collect())[0];
    assert.equal(entry.desired, null);
    assert.equal(entry.state, 'pending');
    await ctx.db.patch(entry._id, {
      state: 'synced',
      appliedRevision: entry.revision,
      lastSuccessAt: Date.now(),
    });
  });
  await step();
  assert.equal((await t.run((ctx) => ctx.db.get(job)))?.phase, 'calendar-wait');
  await t.run((ctx) => ctx.db.patch(job, { externalStartedAt: Date.now() - 7 * 86_400_000 }));
  await step();
  assert.equal((await t.run((ctx) => ctx.db.get(job)))?.phase, 'calendar-revoke');
  await step();
  assert.equal((await t.run((ctx) => ctx.db.get(connection)))?.credential, undefined);
  assert.equal((await t.run((ctx) => ctx.db.get(connection)))?.disconnectPolicy, 'remove');
  assert.equal((await t.run((ctx) => ctx.db.get(job)))?.state, 'pending');
  // Pending revocation never masquerades as completed identity deletion.
  await step();
  assert.equal((await t.run((ctx) => ctx.db.get(job)))?.phase, 'calendar-confirm');
});
test('a lost provider credential cannot be treated as successful remote erasure', async () => {
  const { t, owner, job, step } = await fixture();
  await t.run(async (ctx) => {
    await ctx.db.patch(job, { phase: 'calendar-drain' });
    const connectionId = await ctx.db.insert('calendarConnections', {
      ownerId: owner,
      provider: 'google',
      calendarId: 'calendar',
      state: 'disconnected',
      generation: 1,
      createdAt: 1,
      updatedAt: 1,
    });
    await ctx.db.insert('calendarEntries', {
      connectionId,
      uid: 'still-remote',
      desired: {
        title: 'Private title that must be erased locally',
        when: { kind: 'date', date: '2026-10-30', timeZone: 'Europe/Oslo' },
        url: 'https://gaute.beer/event/test',
      },
      revision: 1,
      state: 'synced',
      attempts: 0,
      nextAttemptAt: 0,
      reconcileAt: 0,
      retireAt: 0,
    });
  });
  await step();
  const entry = (await t.run((ctx) => ctx.db.query('calendarEntries').collect()))[0];
  assert.equal(entry.desired, null);
  assert.equal(entry.state, 'blocked');
  await step();
  await assert.rejects(step(), /Provider cleanup needs operator help/);
  assert.equal((await t.run((ctx) => ctx.db.get(job)))?.phase, 'calendar-wait');
});
