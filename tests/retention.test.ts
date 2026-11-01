import { makeFunctionReference } from 'convex/server';
import test from 'node:test';
import assert from 'node:assert/strict';
import { convexTest } from 'convex-test';
import schema from '../convex/schema';
import { ensurePerson } from '../convex/personIdentity';
import { abandonedGuestCandidate, sweepAbandonedGuests } from '../convex/retention';
import { internalAction } from '../convex/_generated/server';
import { v } from 'convex/values';

test('abandoned guest retention honors migration grace, activity, ownership uncertainty and durable deletion', async (context) => {
  const now = Date.UTC(2028, 0, 1),
    day = 86400000;
  context.mock.timers.enable({ apis: ['Date', 'setTimeout'], now });
  const t = convexTest(schema, {
    '../convex/_generated/server.js': () => import('../convex/_generated/server.js'),
    '../convex/personalDeletion.ts': async () => ({
      tick: internalAction({ args: { id: v.id('personDeletions') }, handler: async () => null }),
    }),
  });
  const ids = await t.run(async (ctx) => {
    const result = [];
    for (const name of ['expired guest', 'linked owner', 'uncertain', 'recently active']) {
      const id = await ensurePerson(ctx, name);
      await ctx.db.patch(id, {
        updatedAt: now - 500 * day,
        createdAt: now - 600 * day,
        ...(name === 'recently active' ? { lastActiveAt: now - day } : {}),
      });
      result.push(id);
    }
    return result;
  });
  const person = (await t.run((ctx) => ctx.db.get(ids[0])))!;
  assert.equal(abandonedGuestCandidate(person, now - 30 * day, now), false);
  assert.equal(abandonedGuestCandidate(person, now - 400 * day, now), true);
  const result = await t.run((ctx) =>
    sweepAbandonedGuests(ctx, now - 400 * day, async (p) =>
      p._id === ids[0] ? true : p._id === ids[2] ? null : false,
    ),
  );
  assert.deepEqual(result, { scanned: 4, requested: 1, uncertain: 1 });
  assert.equal((await t.run((ctx) => ctx.db.query('personDeletions').collect())).length, 1);
  assert.equal((await t.run((ctx) => ctx.db.get(ids[0])))!.deletedAt, now);
  for (const id of ids.slice(1))
    assert.equal((await t.run((ctx) => ctx.db.get(id)))!.deletedAt, undefined);
  await t.run((ctx) => sweepAbandonedGuests(ctx, now - 400 * day, async () => false));
  assert.equal((await t.run((ctx) => ctx.db.query('personDeletions').collect())).length, 1);
});

test('unresolved person and group evidence expires in bounded pages without starving later reports', async (context) => {
  const now = Date.UTC(2028, 0, 1),
    day = 86400000;
  context.mock.timers.enable({ apis: ['Date', 'setTimeout'], now });
  const t = convexTest(schema, {
    '../convex/_generated/server.js': () => import('../convex/_generated/server.js'),
    '../convex/retention.ts': () => import('../convex/retention'),
  });
  await t.run(async (ctx) => {
    const owner = await ensurePerson(ctx, 'evidence-owner'),
      other = await ensurePerson(ctx, 'other');
    const group = await ctx.db.insert('groups', {
      key: 'synthetic-group',
      revision: 0,
      adminHash: 'synthetic-not-a-credential',
      metadata: {},
      createdAt: '2026-01-01',
      updatedAt: '2026-01-01',
    });
    for (let i = 0; i < 101; i++) {
      await ctx.db.insert('personReports', {
        reporterId: owner,
        targetId: other,
        operationId: `old-${i}`,
        inputHash: `hash-${i}`,
        reason: 'other',
        details: 'Old identifying evidence',
        nameEvidence: 'Old name',
        status: 'open',
        createdAt: now - 366 * day,
      });
      await ctx.db.insert('contentReports', {
        groupId: group,
        reporterHash: 'synthetic-hash',
        target: 'group',
        targetId: 'group',
        reason: 'Old reason',
        details: 'Old details',
        evidence: 'Old group evidence',
        status: 'open',
        createdAt: now - 366 * day,
      });
    }
    await ctx.db.insert('personReports', {
      reporterId: owner,
      targetId: other,
      operationId: 'recent',
      inputHash: 'recent',
      reason: 'other',
      details: 'Current evidence',
      status: 'open',
      createdAt: now - day,
    });
  });
  const expire = () =>
    t.mutation(makeFunctionReference<'mutation'>('retention:expireEvidence'), {});
  await expire();
  await expire();
  const people = await t.run((ctx) => ctx.db.query('personReports').collect()),
    groups = await t.run((ctx) => ctx.db.query('contentReports').collect());
  assert.equal(people.filter((row) => row.details === '').length, 101);
  assert.equal(people.find((row) => row.operationId === 'recent')!.details, 'Current evidence');
  assert.ok(
    groups.every(
      (row) => row.evidence === '' && row.details === '' && row.evidenceErasedAt === now,
    ),
  );
  assert.ok(
    [...people, ...groups].every((row) => row.status === 'open'),
    'Evidence expiry must not impersonate moderator resolution',
  );
});
