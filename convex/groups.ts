import { v } from 'convex/values';
import { internalMutation, internalQuery } from './_generated/server';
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

// Each job names its evening so an old deadline cannot close a restarted group.
export const expireEvening = internalMutation({
  args: { groupId: v.id('groups'), eveningRevision: v.number() },
  handler: async (ctx, { groupId, eveningRevision }) => {
    if (process.env.GAUTE_RESTORE_MODE === '1') return;
    await new SharedQueue(ctx).expireEvening(groupId, eveningRevision);
  },
});

// Also initializes legacy groups. One group per job bounds the full-record reads.
export const recoverEvenings = internalMutation({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, { cursor }) => {
    if (process.env.GAUTE_RESTORE_MODE === '1') return;
    const page = await ctx.db.query('groups').paginate({
      cursor: cursor ?? null,
      numItems: 50,
      maximumRowsRead: 50,
      maximumBytesRead: 1024 * 1024,
    });
    for (const group of page.page) {
      if (group.metadata.deletion || group.metadata.eveningClosedAt) continue;
      if (group.eveningExpiresAt !== undefined && group.eveningExpiresAt > Date.now()) continue;
      await ctx.scheduler.runAfter(0, internal.groups.expireEvening, {
        groupId: group._id,
        eveningRevision: group.metadata.eveningRevision ?? 1,
      });
    }
    if (!page.isDone)
      await ctx.scheduler.runAfter(0, internal.groups.recoverEvenings, {
        cursor: page.continueCursor,
      });
  },
});

// Operator-only bulk closure. The cutoff excludes groups created after the
// request, and each job's revision protects a subsequently restarted evening.
export const closeOpenEvening = internalMutation({
  args: { groupId: v.id('groups'), eveningRevision: v.number() },
  handler: async (ctx, { groupId, eveningRevision }) => {
    if (process.env.GAUTE_RESTORE_MODE === '1') throw new Error('Restoration is in progress.');
    await new SharedQueue(ctx).expireEvening(groupId, eveningRevision, true);
  },
});
export const closeOpenEvenings = internalMutation({
  args: { createdBefore: v.number(), cursor: v.optional(v.string()) },
  handler: async (ctx, { createdBefore, cursor }) => {
    if (process.env.GAUTE_RESTORE_MODE === '1') throw new Error('Restoration is in progress.');
    const page = await ctx.db.query('groups').paginate({
      cursor: cursor ?? null,
      numItems: 50,
      maximumRowsRead: 50,
      maximumBytesRead: 1024 * 1024,
    });
    let scheduled = 0;
    let pendingDeletion = 0;
    for (const group of page.page) {
      if (group._creationTime > createdBefore || group.metadata.eveningClosedAt) continue;
      if (group.metadata.deletion) {
        pendingDeletion++;
        continue;
      }
      await ctx.scheduler.runAfter(0, internal.groups.closeOpenEvening, {
        groupId: group._id,
        eveningRevision: group.metadata.eveningRevision ?? 1,
      });
      scheduled++;
    }
    return { scheduled, pendingDeletion, cursor: page.isDone ? null : page.continueCursor };
  },
});
// Counts only: an operator can verify closure without exporting group content.
export const eveningStatus = internalQuery({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, { cursor }) => {
    const page = await ctx.db.query('groups').paginate({
      cursor: cursor ?? null,
      numItems: 50,
      maximumRowsRead: 50,
      maximumBytesRead: 1024 * 1024,
    });
    let open = 0;
    let closed = 0;
    let pendingDeletion = 0;
    for (const group of page.page) {
      if (group.metadata.eveningClosedAt) closed++;
      else {
        open++;
        if (group.metadata.deletion) pendingDeletion++;
      }
    }
    return { open, closed, pendingDeletion, cursor: page.isDone ? null : page.continueCursor };
  },
});
