import { assertRestoreAccess } from './privacyLedger';
import type { QueryCtx } from './_generated/server';
import { v, ConvexError } from 'convex/values';
import { mutation, query } from './_generated/server';
import { SharedQueue } from './model';
import { QueueError } from './error';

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
      throw new ConvexError({ status: error.status, message: error.message });
    throw error;
  }
}
export const create = mutation({
  args: { name: v.optional(v.string()) },
  handler: (ctx, args) => call(ctx, () => new SharedQueue(ctx).create(args.name)),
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
export const paymentRounds = mutation({
  args: { ...credentials, input: v.any() },
  handler: (ctx, args) =>
    call(ctx, () => new SharedQueue(ctx).paymentRounds(args.token, args.input, args)),
});
export const ratings = mutation({
  args: { ...credentials, input: v.any() },
  handler: (ctx, args) =>
    call(ctx, () => new SharedQueue(ctx).ratings(args.token, args.input, args)),
});
export const routes = mutation({
  args: { ...credentials, input: v.any() },
  handler: (ctx, args) =>
    call(ctx, () => new SharedQueue(ctx).routes(args.token, args.input, args)),
});
export const notifications = mutation({
  args: { ...credentials, input: v.any() },
  handler: (ctx, args) =>
    call(ctx, () => new SharedQueue(ctx).notifications(args.token, args.input, args)),
});
export const comeHere = mutation({
  args: credentials,
  handler: (ctx, args) => call(ctx, () => new SharedQueue(ctx).comeHere(args.token, args)),
});
export const presence = mutation({
  args: { ...credentials, input: v.any() },
  handler: (ctx, args) =>
    call(ctx, () => new SharedQueue(ctx).presence(args.token, args.input, args)),
});
export const viewShare = mutation({
  args: credentials,
  handler: (ctx, args) => call(ctx, () => new SharedQueue(ctx).viewShare(args.token, args)),
});
export const safety = mutation({
  args: { ...credentials, input: v.any() },
  handler: (ctx, args) =>
    call(ctx, () => new SharedQueue(ctx).safety(args.token, args.input, args)),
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
