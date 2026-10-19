import { v } from 'convex/values';
import { internalMutation, internalQuery } from './_generated/server';
import { internal } from './_generated/api';

const args = { id: v.id('pushDeliveries') };
export const pending = internalQuery({
  args,
  handler: async (ctx, { id }) => {
    const job = await ctx.db.get(id);
    if (!job || job.expiresAt <= Date.now()) return null;
    const subscription = await ctx.db
      .query('pushSubscriptions')
      .withIndex('member', (q) => q.eq('groupId', job.groupId).eq('memberId', job.memberId))
      .collect();
    return subscription.some((s) => s.token === job.token) ? job : null;
  },
});
export const finish = internalMutation({
  args: {
    ...args,
    ticketId: v.optional(v.string()),
    retry: v.optional(v.boolean()),
    unregister: v.optional(v.boolean()),
  },
  handler: async (ctx, input) => {
    const job = await ctx.db.get(input.id);
    if (!job) return;
    if (input.unregister) {
      const subscriptions = await ctx.db
        .query('pushSubscriptions')
        .withIndex('member', (q) => q.eq('groupId', job.groupId).eq('memberId', job.memberId))
        .collect();
      for (const s of subscriptions) if (s.token === job.token) await ctx.db.delete(s._id);
    }
    if (input.ticketId) {
      await ctx.db.patch(job._id, { ticketId: input.ticketId, expiresAt: Date.now() + 86400000 });
      await ctx.scheduler.runAfter(900000, internal.pushDelivery.deliver, { id: job._id });
    } else if (input.retry && job.attempts < 8 && job.expiresAt > Date.now()) {
      await ctx.db.patch(job._id, { attempts: job.attempts + 1 });
      await ctx.scheduler.runAfter(
        Math.min(300000, 1000 * 2 ** job.attempts),
        internal.pushDelivery.deliver,
        { id: job._id },
      );
    } else await ctx.db.delete(job._id);
  },
});
