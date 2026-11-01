import { ConvexError, v } from 'convex/values';
import { query } from './_generated/server';
import { ownerMutation as mutation } from './ownerMutation';
import type { QueryCtx, MutationCtx } from './_generated/server';
import type { Id } from './_generated/dataModel';
import { currentPerson } from './people';
import { identityDigest } from './identityModel';
import { openPrivate, sealPrivate } from './privateEnvelope';
import { validatePrivateSync, type PrivateSyncState } from '../src/lib/private-sync-state';

export async function readPrivateSync(ctx: Pick<QueryCtx, 'db'>, personId: Id<'people'>) {
  const row = await ctx.db
    .query('personCloudState')
    .withIndex('person', (q) => q.eq('personId', personId))
    .unique();
  return row
    ? {
        revision: row.revision,
        data: await openPrivate<PrivateSyncState>(row.sealed, `gaute-private-state:${personId}`),
        updatedAt: row.updatedAt,
      }
    : { revision: 0, data: null, updatedAt: null };
}
export async function writePrivateSync(
  ctx: MutationCtx,
  personId: Id<'people'>,
  operationId: string,
  expectedRevision: number,
  value: unknown,
) {
  if (
    !/^[A-Za-z0-9_-]{16,120}$/.test(operationId) ||
    !Number.isSafeInteger(expectedRevision) ||
    expectedRevision < 0
  )
    throw new ConvexError('Invalid synchronization operation.');
  const data = await validatePrivateSync(value),
    inputHash = await identityDigest(JSON.stringify([expectedRevision, data]));
  const done = await ctx.db
    .query('personCloudOperations')
    .withIndex('operation', (q) => q.eq('personId', personId).eq('operationId', operationId))
    .unique();
  if (done) {
    if (done.inputHash !== inputHash)
      throw new ConvexError('Synchronization operation was already used.');
    return { revision: done.revision };
  }
  const row = await ctx.db
    .query('personCloudState')
    .withIndex('person', (q) => q.eq('personId', personId))
    .unique();
  if ((row?.revision ?? 0) !== expectedRevision)
    throw new ConvexError({
      code: 'PRIVATE_SYNC_CONFLICT',
      message: 'Private data changed on another device. Review both versions.',
    });
  const revision = expectedRevision + 1,
    sealed = await sealPrivate(data, `gaute-private-state:${personId}`),
    updatedAt = Date.now();
  if (row) await ctx.db.patch(row._id, { revision, sealed, updatedAt });
  else await ctx.db.insert('personCloudState', { personId, revision, sealed, updatedAt });
  await ctx.db.insert('personCloudOperations', {
    personId,
    operationId,
    inputHash,
    revision,
    createdAt: updatedAt,
  });
  return { revision };
}
export const read = query({
  args: { expectedPersonId: v.optional(v.id('people')) },
  handler: async (ctx, { expectedPersonId }) => {
    const person = await currentPerson(ctx);
    if (expectedPersonId !== undefined && expectedPersonId !== person._id)
      throw new ConvexError('Identity changed. Reconnect explicitly.');
    return readPrivateSync(ctx, person._id);
  },
});
export const write = mutation({
  args: {
    operationId: v.string(),
    expectedRevision: v.number(),
    data: v.any(),
    expectedPersonId: v.id('people'),
  },
  handler: async (ctx, args) => {
    const person = await currentPerson(ctx);
    if (person._id !== args.expectedPersonId)
      throw new ConvexError('Identity changed. Reconnect explicitly.');
    return writePrivateSync(ctx, person._id, args.operationId, args.expectedRevision, args.data);
  },
});
