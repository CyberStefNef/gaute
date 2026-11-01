import { v } from 'convex/values';
import { paginationOptsValidator, makeFunctionReference } from 'convex/server';
import { query, internalQuery, internalMutation } from './_generated/server';
import { ownerMutation as mutation } from './ownerMutation';
import { currentPerson } from './people';
import { submitPersonReport, resolvePersonReport } from './socialSafetyModel';
export const blocks = query({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, { paginationOpts }) => {
    const person = await currentPerson(ctx);
    if (paginationOpts.numItems > 50) throw Error('Read at most 50 blocks.');
    const page = await ctx.db
      .query('personBlocks')
      .withIndex('owner', (q) => q.eq('ownerId', person._id))
      .paginate(paginationOpts);
    return {
      ...page,
      page: page.page.map((row) => ({
        personId: row.otherId,
        label: row.label ?? null,
        blockedAt: row.createdAt,
      })),
    };
  },
});
export const report = mutation({
  args: {
    operationId: v.string(),
    targetId: v.id('people'),
    reason: v.union(
      v.literal('abuse'),
      v.literal('hate'),
      v.literal('impersonation'),
      v.literal('spam'),
      v.literal('other'),
    ),
    details: v.string(),
    eventId: v.optional(v.id('privateEvents')),
  },
  handler: async (ctx, args) => submitPersonReport(ctx, await currentPerson(ctx), args),
});
export const reportEvent = mutation({
  args: {
    operationId: v.string(),
    eventId: v.id('privateEvents'),
    reason: v.union(
      v.literal('abuse'),
      v.literal('hate'),
      v.literal('impersonation'),
      v.literal('spam'),
      v.literal('other'),
    ),
    details: v.string(),
  },
  handler: async (ctx, args) => {
    const person = await currentPerson(ctx),
      event = await ctx.db.get(args.eventId);
    if (!event) throw Error('Report target unavailable.');
    return submitPersonReport(ctx, person, { ...args, targetId: event.ownerId });
  },
});
export const reports = query({
  args: {},
  handler: async (ctx) => {
    const person = await currentPerson(ctx);
    return (
      await ctx.db
        .query('personReports')
        .withIndex('reporter', (q) => q.eq('reporterId', person._id))
        .order('desc')
        .take(50)
    ).map((row) => ({ id: row._id, status: row.status, createdAt: row.createdAt }));
  },
});
// Same operator-only boundary as existing group moderation. No client role or
// public person identifier grants report-review or suspension authority.
export const pending = internalQuery({
  args: {},
  handler: (ctx) =>
    ctx.db
      .query('personReports')
      .withIndex('status', (q) => q.eq('status', 'open'))
      .order('asc')
      .take(100),
});
export const resolve = internalMutation({
  args: {
    reportId: v.id('personReports'),
    resolution: v.union(v.literal('dismiss'), v.literal('suspend-sharing')),
  },
  handler: (ctx, { reportId, resolution }) => resolvePersonReport(ctx, reportId, resolution),
});
export const resumeSharing = internalMutation({
  args: { personId: v.id('people') },
  handler: async (ctx, { personId }) => {
    const person = await ctx.db.get(personId);
    if (!person || person.deletedAt !== undefined) throw Error('Identity unavailable.');
    // The publication cutoff remains: lifting suspension never republishes old activity.
    await ctx.db.patch(personId, { suspendedAt: undefined, updatedAt: Date.now() });
  },
});
export const expire = internalMutation({
  args: {},
  handler: async (ctx) => {
    if (process.env.GAUTE_RESTORE_MODE === '1') return;
    const rows = await ctx.db
      .query('personReports')
      .withIndex('resolved', (q) =>
        q.eq('status', 'resolved').lt('resolvedAt', Date.now() - 90 * 86_400_000),
      )
      .take(100);
    for (const row of rows) await ctx.db.delete(row._id);
    if (rows.length === 100)
      await ctx.scheduler.runAfter(0, makeFunctionReference<'mutation'>('socialSafety:expire'), {});
  },
});
