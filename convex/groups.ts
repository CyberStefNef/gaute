import { assertRestoreAccess } from './privacyLedger';
import type { QueryCtx } from './_generated/server';
import { v, ConvexError } from 'convex/values';
import { mutation, query, internalMutation } from './_generated/server';
import { SharedQueue } from './model';
import { QueueError } from './error';
import { internal } from './_generated/api';

const credentials = {
  eveningRevision: v.optional(v.number()),
  participationRevision: v.optional(v.number()),
  token: v.string(),
  memberToken: v.optional(v.string()),
  adminToken: v.optional(v.string()),
};
async function call<T>(ctx: Pick<QueryCtx, 'db'>, work: () => Promise<T>): Promise<T> {
  try {
    await assertRestoreAccess(ctx);
    if (process.env.GAUTE_RESTORE_MODE === '1')
      throw new ConvexError('Private data restoration is in progress.');
    return await work();
  } catch (error) {
    if (error instanceof QueueError)
      throw new ConvexError({
        status: error.status,
        message: error.message,
        ...(error.rejectedOperationIds.length
          ? { rejectedOperationIds: error.rejectedOperationIds }
          : {}),
      });
    throw error;
  }
}
export const create = mutation({
  args: {
    name: v.optional(v.string()),
    preparation: v.optional(
      v.object({ token: v.string(), adminToken: v.string(), memberToken: v.string() }),
    ),
  },
  handler: (ctx, args) => call(ctx, () => new SharedQueue(ctx).create(args.name, args.preparation)),
});
export const prepareCreate = mutation({
  args: {},
  handler: (ctx) => call(ctx, () => new SharedQueue(ctx).prepareCreate()),
});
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
export const snapshot = query({
  args: credentials,
  handler: (ctx, args) => call(ctx, () => new SharedQueue(ctx).get(args.token, args)),
});
export const apply = mutation({
  args: { ...credentials, input: v.any() },
  handler: (ctx, args) => call(ctx, () => new SharedQueue(ctx).apply(args.token, args.input, args)),
});
export const member = mutation({
  args: { ...credentials, input: v.any() },
  handler: (ctx, args) =>
    call(ctx, () => new SharedQueue(ctx).member(args.token, args.input, args)),
});
export const prepareJoin = mutation({
  args: credentials,
  handler: (ctx, args) => call(ctx, () => new SharedQueue(ctx).prepareJoin(args.token)),
});
export const paymentRounds = mutation({
  args: { ...credentials, input: v.any() },
  handler: (ctx, args) =>
    call(ctx, () => {
      const queue = new SharedQueue(ctx);
      return queue.withActionReceipt(args.token, args.input, args, 'paymentRounds', () =>
        queue.paymentRounds(args.token, args.input, args),
      );
    }),
});
export const ratings = mutation({
  args: { ...credentials, input: v.any() },
  handler: (ctx, args) =>
    call(ctx, () => {
      const queue = new SharedQueue(ctx);
      return queue.withActionReceipt(args.token, args.input, args, 'ratings', () =>
        queue.ratings(args.token, args.input, args),
      );
    }),
});
export const routes = mutation({
  args: { ...credentials, input: v.any() },
  handler: (ctx, args) =>
    call(ctx, () => {
      const queue = new SharedQueue(ctx);
      return queue.withActionReceipt(args.token, args.input, args, 'routes', () =>
        queue.routes(args.token, args.input, args),
      );
    }),
});
export const notifications = mutation({
  args: { ...credentials, input: v.any() },
  handler: (ctx, args) =>
    call(ctx, () => new SharedQueue(ctx).notifications(args.token, args.input, args)),
});
export const comeHere = mutation({
  args: { ...credentials, input: v.optional(v.any()) },
  handler: (ctx, args) =>
    call(ctx, () => {
      const queue = new SharedQueue(ctx);
      return queue.withActionReceipt(args.token, args.input, args, 'comeHere', async () => {
        await queue.comeHere(args.token, args);
        return null;
      });
    }),
});
export const presence = mutation({
  args: { ...credentials, input: v.any() },
  handler: (ctx, args) =>
    call(ctx, () => {
      const queue = new SharedQueue(ctx);
      return queue.withActionReceipt(args.token, args.input, args, 'presence', () =>
        queue.presence(args.token, args.input, args),
      );
    }),
});
export const viewShare = mutation({
  args: credentials,
  handler: (ctx, args) => call(ctx, () => new SharedQueue(ctx).viewShare(args.token, args)),
});
export const safety = mutation({
  args: { ...credentials, input: v.any() },
  handler: (ctx, args) =>
    call(ctx, () => {
      const queue = new SharedQueue(ctx);
      return queue.withActionReceipt(args.token, args.input, args, 'safety', () =>
        queue.safety(args.token, args.input, args),
      );
    }),
});
export const deleteMembership = mutation({
  args: credentials,
  handler: (ctx, args) => call(ctx, () => new SharedQueue(ctx).deleteMembership(args.token, args)),
});

export const lifecycle = mutation({
  args: { ...credentials, input: v.any() },
  handler: (ctx, args) =>
    call(ctx, () => new SharedQueue(ctx).lifecycle(args.token, args.input, args)),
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
