// Test-only capability transport for exercising the shared group model and the
// offline queue directly. The application reaches groups only through the
// authenticated groupPrivacy API; this module is never deployed.
import { makeFunctionReference } from 'convex/server';
import { assertRestoreAccess } from '../convex/privacyLedger';
import type { QueryCtx } from '../convex/_generated/server';
import { v, ConvexError } from 'convex/values';
import { mutation, query } from '../convex/_generated/server';
import { SharedQueue } from '../convex/model';
import { QueueError } from '../convex/error';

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

export const groupApi = {
  create: makeFunctionReference<any, any, any>('groupHarness:create'),
  prepareCreate: makeFunctionReference<any, any, any>('groupHarness:prepareCreate'),
  snapshot: makeFunctionReference<any, any, any>('groupHarness:snapshot'),
  apply: makeFunctionReference<any, any, any>('groupHarness:apply'),
  member: makeFunctionReference<any, any, any>('groupHarness:member'),
  prepareJoin: makeFunctionReference<any, any, any>('groupHarness:prepareJoin'),
  paymentRounds: makeFunctionReference<any, any, any>('groupHarness:paymentRounds'),
  ratings: makeFunctionReference<any, any, any>('groupHarness:ratings'),
  routes: makeFunctionReference<any, any, any>('groupHarness:routes'),
  notifications: makeFunctionReference<any, any, any>('groupHarness:notifications'),
  comeHere: makeFunctionReference<any, any, any>('groupHarness:comeHere'),
  presence: makeFunctionReference<any, any, any>('groupHarness:presence'),
  viewShare: makeFunctionReference<any, any, any>('groupHarness:viewShare'),
  safety: makeFunctionReference<any, any, any>('groupHarness:safety'),
  deleteMembership: makeFunctionReference<any, any, any>('groupHarness:deleteMembership'),
  lifecycle: makeFunctionReference<any, any, any>('groupHarness:lifecycle'),
};
