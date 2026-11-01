import type { GenericMutationCtx } from 'convex/server';
import { v } from 'convex/values';
import { authComponent } from './auth';
import { components, mutation, type DataModel } from './functions';

type Ctx = GenericMutationCtx<DataModel>;
async function actor(ctx: Ctx) {
  const user = await authComponent.getAuthUser(ctx);
  const identity = await ctx.auth.getUserIdentity();
  if (typeof identity?.sessionId !== 'string') throw new Error('Active session required.');
  return {
    userId: user._id,
    sessionId: identity.sessionId,
    isAnonymous: user.isAnonymous === true,
  };
}
async function owner(ctx: Ctx, userId: string) {
  return ctx.db
    .query('personAuthBindings')
    .withIndex('authUser', (q) => q.eq('authUserId', userId))
    .unique();
}
async function digest(value: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}
async function sourceActive(ctx: Ctx, transfer: DataModel['transfers']['document']) {
  const session = await ctx.runQuery(components.betterAuth.adapter.findOne, {
    model: 'session',
    where: [
      { field: '_id', value: transfer.sourceSessionId },
      { field: 'userId', value: transfer.sourceUserId },
      { field: 'expiresAt', operator: 'gt', value: Date.now() },
    ],
  });
  if (!session || (await owner(ctx, transfer.sourceUserId))?.personId !== transfer.personId)
    throw new Error('Transfer unavailable.');
}

// This fixture tests domain transfer using separate supported anonymous sessions.
// It does not implement app links, native credential persistence or group handoff.
export const offer = mutation({
  args: {},
  handler: async (ctx) => {
    const source = await actor(ctx);
    if (!source.isAnonymous) throw new Error('Guest transfer required.');
    const from = await owner(ctx, source.userId);
    if (!from) throw new Error('Source ownership required.');
    const capability = crypto.randomUUID() + crypto.randomUUID();
    const expiresAt = Date.now() + 3 * 60_000;
    const id = await ctx.db.insert('transfers', {
      sourceUserId: source.userId,
      sourceSessionId: source.sessionId,
      personId: from.personId,
      capabilityHash: await digest(capability),
      expiresAt,
      state: 'offered',
    });
    // Deliver separately from public invites. Neither value is a session credential.
    return { id, capability, expiresAt };
  },
});

export const claim = mutation({
  args: { id: v.id('transfers'), capability: v.string(), confirm: v.literal(true) },
  handler: async (ctx, { id, capability }) => {
    const target = await actor(ctx);
    if (!target.isAnonymous) throw new Error('Empty guest destination required.');
    const transfer = await ctx.db.get('transfers', id);
    if (
      !transfer ||
      transfer.expiresAt <= Date.now() ||
      transfer.state === 'cancelled' ||
      transfer.capabilityHash !== (await digest(capability))
    )
      throw new Error('Transfer unavailable.');
    if (transfer.targetUserId) {
      if (transfer.targetUserId !== target.userId || transfer.targetSessionId !== target.sessionId)
        throw new Error('Transfer unavailable.');
      return { state: transfer.state };
    }
    await sourceActive(ctx, transfer);
    if (target.userId === transfer.sourceUserId || (await owner(ctx, target.userId)))
      throw new Error('Existing destination requires an explicit switch or merge.');
    await ctx.db.patch('transfers', id, {
      state: 'claimed',
      targetUserId: target.userId,
      targetSessionId: target.sessionId,
    });
    // No destination ownership before its separate credentials are persisted and
    // acknowledged. A lost claim response leaves the source fully usable.
    return { state: 'claimed' };
  },
});

export const acknowledge = mutation({
  args: {
    id: v.id('transfers'),
    credentialsPersisted: v.literal(true),
    // Fixture-only transaction fault injection; never an application API option.
    failAfterRevocation: v.optional(v.boolean()),
  },
  handler: async (ctx, { id, failAfterRevocation }) => {
    const target = await actor(ctx);
    if (!target.isAnonymous) throw new Error('Guest destination required.');
    const transfer = await ctx.db.get('transfers', id);
    if (
      !transfer ||
      transfer.targetUserId !== target.userId ||
      transfer.targetSessionId !== target.sessionId
    )
      throw new Error('Transfer unavailable.');
    if (transfer.state === 'completed') return transfer.personId;
    if (transfer.state !== 'claimed' || transfer.expiresAt <= Date.now())
      throw new Error('Transfer unavailable.');
    await sourceActive(ctx, transfer);
    if (await owner(ctx, target.userId))
      throw new Error('Destination now owns data; switch or merge required.');
    await ctx.db.insert('personAuthBindings', {
      authUserId: target.userId,
      personId: transfer.personId,
    });
    await ctx.runMutation(components.betterAuth.adapter.deleteOne, {
      input: { model: 'session', where: [{ field: '_id', value: transfer.sourceSessionId }] },
    });
    if (failAfterRevocation) throw new Error('Fixture interruption after revocation.');
    await ctx.db.patch('transfers', id, { state: 'completed' });
    return transfer.personId;
  },
});

export const cancel = mutation({
  args: { id: v.id('transfers') },
  handler: async (ctx, { id }) => {
    const source = await actor(ctx);
    const transfer = await ctx.db.get('transfers', id);
    if (
      !transfer ||
      transfer.sourceUserId !== source.userId ||
      transfer.sourceSessionId !== source.sessionId ||
      transfer.state === 'completed'
    )
      throw new Error('Transfer unavailable.');
    await ctx.db.patch('transfers', id, { state: 'cancelled' });
  },
});
