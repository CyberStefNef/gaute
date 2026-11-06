import { v } from 'convex/values';
import { internalMutation } from './_generated/server';
import { SharedQueue } from './model';
import { internal } from './_generated/api';

// Groups are reached only through the authenticated groupPrivacy API. These
// internal workers expire unused preparations and finish durable deletions.
export const expireCreations = internalMutation({
  args: {},
  handler: async (ctx) => {
    const receipts = await ctx.db
      .query('groupCreations')
      .withIndex('pending', (q) => q.eq('status', 'pending').lte('expiresAt', Date.now()))
      .take(100);
    for (const receipt of receipts) await ctx.db.delete(receipt._id);
    if (receipts.length === 100)
      await ctx.scheduler.runAfter(0, internal.groups.expireCreations, {});
    return receipts.length;
  },
});

// A lost client response must not leave the rest of the group frozen.
export const continueDeletion = internalMutation({
  args: { groupId: v.id('groups'), continuation: v.string() },
  handler: (ctx, { groupId, continuation }) =>
    new SharedQueue(ctx).continueDeletion(groupId, continuation),
});

// Scheduled-function state is outside data exports. Recover durable deletion
// markers after restore, and when a continuation exhausts platform retries.
export const recoverDeletions = internalMutation({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, { cursor }) => {
    const page = await ctx.db.query('groups').paginate({
      cursor: cursor ?? null,
      numItems: 50,
      maximumRowsRead: 50,
      maximumBytesRead: 1024 * 1024,
    });
    for (const group of page.page) {
      const continuation = group.metadata.deletion?.continuation;
      if (typeof continuation === 'string')
        await ctx.scheduler.runAfter(0, internal.groups.continueDeletion, {
          groupId: group._id,
          continuation,
        });
    }
    if (!page.isDone)
      await ctx.scheduler.runAfter(0, internal.groups.recoverDeletions, {
        cursor: page.continueCursor,
      });
  },
});
