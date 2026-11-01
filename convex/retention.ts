import { makeFunctionReference } from 'convex/server';
import { internalMutation } from './_generated/server';
import type { MutationCtx } from './_generated/server';
import type { Doc } from './_generated/dataModel';
import { components } from './_generated/api';
import { beginPersonDeletion } from './personalDeletion';
const DAY = 86400000;
export function abandonedGuestCandidate(
  person: Doc<'people'>,
  policyStartedAt: number,
  now: number,
) {
  return (
    person.deletedAt === undefined &&
    !person.mergedInto &&
    person.mergingAt === undefined &&
    Math.max(person.lastActiveAt ?? person.updatedAt, policyStartedAt) < now - 365 * DAY
  );
}
export async function sweepAbandonedGuests(
  ctx: MutationCtx,
  policyStartedAt: number,
  isUnrecoverableGuest: (person: Doc<'people'>) => Promise<boolean | null>,
) {
  const old = await ctx.db
    .query('retentionState')
    .withIndex('key', (q) => q.eq('key', 'abandoned-guests'))
    .unique();
  const page = await ctx.db.query('people').paginate({ cursor: old?.cursor ?? null, numItems: 25 });
  let requested = 0,
    uncertain = 0;
  for (const person of page.page) {
    if (!abandonedGuestCandidate(person, policyStartedAt, Date.now())) continue;
    const decision = await isUnrecoverableGuest(person);
    if (decision === null) uncertain++;
    else if (decision) {
      await beginPersonDeletion(ctx, person._id, `retention_${person._id}`);
      requested++;
    }
  }
  const value = {
    key: 'abandoned-guests' as const,
    cursor: page.isDone ? null : page.continueCursor,
    scanned: (old?.scanned ?? 0) + page.page.length,
    requested: (old?.requested ?? 0) + requested,
    uncertain: (old?.uncertain ?? 0) + uncertain,
    updatedAt: Date.now(),
  };
  if (old) await ctx.db.patch(old._id, value);
  else await ctx.db.insert('retentionState', value);
  if (!page.isDone)
    await ctx.scheduler.runAfter(1000, makeFunctionReference<'mutation'>('retention:sweep'), {});
  return { scanned: page.page.length, requested, uncertain };
}
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    if (process.env.GAUTE_RESTORE_MODE === '1' || process.env.GAUTE_RETENTION_ENABLED !== '1')
      return;
    const startedAt = Date.parse(process.env.GAUTE_RETENTION_POLICY_START ?? '');
    if (!Number.isSafeInteger(startedAt) || startedAt > Date.now())
      throw Error('A published retention policy start is required.');
    return sweepAbandonedGuests(ctx, startedAt, async (person) => {
      // Missing proof never becomes permission to erase a claimed/recoverable
      // profile. Real provider accounts and any live session protect the owner.
      const bindings = await ctx.db
        .query('personAuthBindings')
        .withIndex('person', (q) => q.eq('personId', person._id))
        .take(101);
      const access = await ctx.db
        .query('personAccess')
        .withIndex('person', (q) => q.eq('personId', person._id))
        .take(101);
      if (bindings.length > 100 || access.length > 100) return null;
      const ids = [...new Set([...bindings, ...access].map((row) => row.authUserId))];
      if (!ids.length) return null;
      for (const userId of ids) {
        const user = await ctx.runQuery(components.betterAuth.adapter.findOne, {
          model: 'user',
          where: [{ field: '_id', value: userId }],
        });
        if (!user) return null;
        if (user.isAnonymous !== true) return false;
        const accounts = await ctx.runQuery(components.betterAuth.adapter.findMany, {
          model: 'account',
          where: [{ field: 'userId', value: userId }],
          paginationOpts: { numItems: 1, cursor: null },
        });
        if (accounts.page.length) return false;
        const sessions = await ctx.runQuery(components.betterAuth.adapter.findMany, {
          model: 'session',
          where: [
            { field: 'userId', value: userId },
            { field: 'expiresAt', operator: 'gt', value: Date.now() },
          ],
          paginationOpts: { numItems: 1, cursor: null },
        });
        if (sessions.page.length) return false;
      }
      return true;
    });
  },
});
export const expireEvidence = internalMutation({
  args: {},
  handler: async (ctx) => {
    if (process.env.GAUTE_RESTORE_MODE === '1') return;
    // Unresolved reports retain actionable evidence for at most one year. They
    // remain visibly open for support, with content erased rather than silently
    // treated as resolved. Resolved reports use the existing 90-day workers.
    const rows = await ctx.db
      .query('personReports')
      .withIndex('evidenceRetention', (q) =>
        q
          .eq('status', 'open')
          .eq('evidenceErasedAt', undefined)
          .lt('createdAt', Date.now() - 365 * DAY),
      )
      .take(100);
    for (const row of rows)
      await ctx.db.patch(row._id, {
        details: '',
        nameEvidence: undefined,
        eventEvidence: undefined,
        evidenceErasedAt: Date.now(),
      });
    const groups = await ctx.db
      .query('contentReports')
      .withIndex('evidenceRetention', (q) =>
        q
          .eq('status', 'open')
          .eq('evidenceErasedAt', undefined)
          .lt('createdAt', Date.now() - 365 * DAY),
      )
      .take(100);
    for (const row of groups)
      await ctx.db.patch(row._id, {
        details: '',
        evidence: '',
        reason: 'Expired evidence',
        evidenceErasedAt: Date.now(),
      });
    if (rows.length === 100 || groups.length === 100)
      await ctx.scheduler.runAfter(
        0,
        makeFunctionReference<'mutation'>('retention:expireEvidence'),
        {},
      );
  },
});

export const expireTransient = internalMutation({
  args: {},
  handler: async (ctx) => {
    if (process.env.GAUTE_RESTORE_MODE === '1') return;
    for (const row of await ctx.db
      .query('eventGroupInvites')
      .withIndex('expiry', (q) => q.lt('expiresAt', Date.now() - 30 * DAY))
      .take(100))
      await ctx.db.delete(row._id);
    // Full current checkpoints supersede old application tables. This minimal
    // replay/audit ledger is never used to authorize a historical-only restore.
    for (const row of await ctx.db
      .query('privacyLedger')
      .withIndex('time', (q) => q.lt('createdAt', Date.now() - 90 * DAY))
      .take(100))
      await ctx.db.delete(row._id);
  },
});
