import { v } from 'convex/values';
import { internalMutation, internalQuery } from './_generated/server';
import { SharedQueue } from './model';
import { internal } from './_generated/api';

// Operator-only dashboard/CLI functions. Never expose these as public mutations.
export const pending = internalQuery({
  args: {},
  handler: (ctx) =>
    ctx.db
      .query('contentReports')
      .withIndex('status', (q) => q.eq('status', 'open'))
      .order('asc')
      .take(100),
});
export const resolve = internalMutation({
  args: {
    reportId: v.id('contentReports'),
    resolution: v.union(v.literal('dismiss'), v.literal('remove'), v.literal('suspend')),
  },
  handler: (ctx, { reportId, resolution }) =>
    new SharedQueue(ctx).resolveReport(reportId, resolution),
});
export const expire = internalMutation({
  args: {},
  handler: async (ctx) => {
    if (process.env.GAUTE_RESTORE_MODE === '1') return;
    const reports = await ctx.db
      .query('contentReports')
      .withIndex('resolved', (q) =>
        q.eq('status', 'resolved').lt('resolvedAt', Date.now() - 90 * 86400000),
      )
      .take(100);
    for (const report of reports) await ctx.db.delete(report._id);
    if (reports.length === 100) await ctx.scheduler.runAfter(0, internal.moderation.expire, {});
    return reports.length;
  },
});
