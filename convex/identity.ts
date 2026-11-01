import { appendPrivacyLedger } from './privacyLedger';
import { ConvexError, v } from 'convex/values';
import { query, internalMutation } from './_generated/server';
import { ownerMutation as mutation } from './ownerMutation';
import { components } from './_generated/api';
import { currentPerson } from './people';
import {
  identityDigest,
  identityActor,
  IdentityModel,
  restorePersonGroups,
  rotatePersonGroups,
} from './identityModel';
import { privateVaultConfigured } from './privateEnvelope';
import { maySelectPerson } from './personIdentity';

export const recovery = query({
  args: {},
  handler: async () => ({
    google:
      process.env.GAUTE_RECOVERY_ENABLED === '1' &&
      Boolean(
        process.env.GAUTE_IDENTITY_GOOGLE_CLIENT_ID &&
        process.env.GAUTE_IDENTITY_GOOGLE_CLIENT_SECRET,
      ),
    apple:
      process.env.GAUTE_RECOVERY_ENABLED === '1' &&
      Boolean(
        process.env.GAUTE_IDENTITY_APPLE_CLIENT_ID &&
        process.env.GAUTE_IDENTITY_APPLE_CLIENT_SECRET,
      ),
    groupVault: privateVaultConfigured(),
  }),
});
export const choices = query({
  args: {},
  handler: async (ctx) => {
    const actor = await identityActor(ctx),
      person = await currentPerson(ctx);
    const bindings = await ctx.db
      .query('personAuthBindings')
      .withIndex('authUser', (q) => q.eq('authUserId', actor.userId))
      .collect();
    const access = await ctx.db
      .query('personAccess')
      .withIndex('user', (q) => q.eq('authUserId', actor.userId))
      .take(11);
    const ids = [...new Set([...bindings, ...access].map((row) => row.personId))],
      result = [];
    for (const id of ids) {
      const row = await ctx.db.get(id);
      if (row && row.deletedAt === undefined)
        result.push({ id, displayName: row.displayName, current: id === person._id });
    }
    return result;
  },
});
export const saveGroups = mutation({
  args: {
    proofs: v.array(
      v.object({ token: v.string(), memberToken: v.string(), adminToken: v.optional(v.string()) }),
    ),
  },
  handler: async (ctx, { proofs }) =>
    new IdentityModel(ctx, await identityActor(ctx)).saveGroups(proofs),
});
export const restoreGroups = query({
  args: {},
  handler: async (ctx) => restorePersonGroups(ctx, await currentPerson(ctx)),
});
export const offer = mutation({
  args: { mode: v.union(v.literal('transfer'), v.literal('sync')) },
  handler: async (ctx, { mode }) => new IdentityModel(ctx, await identityActor(ctx)).offer(mode),
});
export const claim = mutation({
  args: { id: v.id('identityPairings'), token: v.string(), confirm: v.literal(true) },
  handler: async (ctx, { id, token }) =>
    new IdentityModel(ctx, await identityActor(ctx)).claim(id, token),
});
export const approve = mutation({
  args: { id: v.id('identityPairings'), confirmation: v.string() },
  handler: async (ctx, { id, confirmation }) =>
    new IdentityModel(ctx, await identityActor(ctx)).approve(id, confirmation),
});
export const acknowledge = mutation({
  args: {
    id: v.id('identityPairings'),
    expectedDestination: v.union(v.id('people'), v.null()),
    credentialsPersisted: v.literal(true),
  },
  handler: async (ctx, { id, expectedDestination }) =>
    new IdentityModel(ctx, await identityActor(ctx)).acknowledge(id, expectedDestination),
});
export const switchProfile = mutation({
  args: { personId: v.id('people'), expectedPersonId: v.id('people') },
  handler: async (ctx, args) =>
    new IdentityModel(ctx, await identityActor(ctx)).switchProfile(
      args.personId,
      args.expectedPersonId,
    ),
});
export const pairingStatus = query({
  args: { id: v.id('identityPairings') },
  handler: async (ctx, { id }) => {
    const actor = await identityActor(ctx),
      row = await ctx.db.get(id);
    if (!row || ![row.sourceSessionId, row.targetSessionId].includes(actor.sessionId))
      throw new ConvexError('Pairing unavailable.');
    return {
      state: row.expiresAt <= Date.now() && row.state !== 'completed' ? 'expired' : row.state,
      confirmation: row.confirmation ?? null,
      mode: row.mode,
      expiresAt: row.expiresAt,
    };
  },
});
export const cancel = mutation({
  args: { id: v.id('identityPairings') },
  handler: async (ctx, { id }) => {
    const actor = await identityActor(ctx),
      row = await ctx.db.get(id);
    if (
      !row ||
      ![row.sourceSessionId, row.targetSessionId].includes(actor.sessionId) ||
      row.state === 'completed'
    )
      throw new ConvexError('Pairing unavailable.');
    await ctx.db.patch(id, { state: 'cancelled' });
  },
});
export const sessions = query({
  args: {},
  handler: async (ctx) => {
    const actor = await identityActor(ctx),
      person = await currentPerson(ctx);
    const rows = await ctx.db
      .query('personSessions')
      .withIndex('person', (q) => q.eq('personId', person._id))
      .take(101);
    if (rows.length > 100) throw new ConvexError('Session reconciliation required.');
    const result = [];
    for (const row of rows) {
      const live = await ctx.runQuery(components.betterAuth.adapter.findOne, {
        model: 'session',
        where: [
          { field: '_id', value: row.sessionId },
          { field: 'expiresAt', operator: 'gt', value: Date.now() },
        ],
      });
      if (live)
        result.push({
          id: row._id,
          label: row.label,
          current: row.sessionId === actor.sessionId,
          seenAt: row.seenAt,
        });
    }
    return result;
  },
});
export const renameSession = mutation({
  args: { label: v.string() },
  handler: async (ctx, { label }) => {
    const actor = await identityActor(ctx),
      name = label.trim();
    if (!name || name.length > 60 || /[\u0000-\u001f]/.test(name))
      throw new ConvexError('Use a device label of 1–60 characters.');
    const row = await ctx.db
      .query('personSessions')
      .withIndex('session', (q) => q.eq('sessionId', actor.sessionId))
      .unique();
    if (!row) throw new ConvexError('Initialize this device first.');
    await ctx.db.patch(row._id, { label: name });
  },
});
export const revokeSession = mutation({
  args: { id: v.id('personSessions') },
  handler: async (ctx, { id }) => {
    const person = await currentPerson(ctx),
      actor = await identityActor(ctx),
      row = await ctx.db.get(id);
    if (
      !row ||
      row.personId !== person._id ||
      row.sessionId === actor.sessionId ||
      !(await maySelectPerson(ctx, actor.userId, person._id))
    )
      throw new ConvexError('Select another authorized device.');
    await appendPrivacyLedger(ctx, {
      kind: 'session-revoke',
      ownerId: person._id,
      sessionId: row.sessionId,
    });
    await rotatePersonGroups(ctx, person);
    await ctx.runMutation(components.betterAuth.adapter.deleteOne, {
      input: { model: 'session', where: [{ field: '_id', value: row.sessionId }] },
    });
    await ctx.db.delete(row._id);
  },
});
export const cleanup = internalMutation({
  args: {},
  handler: async (ctx) => {
    if (process.env.GAUTE_RESTORE_MODE === '1') return;
    for (const row of await ctx.db
      .query('identityPairings')
      .withIndex('expiry', (q) => q.lt('expiresAt', Date.now() - 86_400_000))
      .take(100))
      await ctx.db.delete(row._id);
    for (const row of await ctx.db
      .query('personSessions')
      .withIndex('seen', (q) => q.lt('seenAt', Date.now() - 86_400_000))
      .take(100)) {
      const live = await ctx.runQuery(components.betterAuth.adapter.findOne, {
        model: 'session',
        where: [
          { field: '_id', value: row.sessionId },
          { field: 'expiresAt', operator: 'gt', value: Date.now() },
        ],
      });
      if (!live) await ctx.db.delete(row._id);
      else await ctx.db.patch(row._id, { seenAt: Date.now() });
    }
  },
});

// A read-only receipt lets the source learn that transfer completed after its
// own session was revoked. It exposes no profile, confirmation code or access.
export const pairReceipt = query({
  args: { id: v.id('identityPairings'), token: v.string() },
  handler: async (ctx, { id, token }) => {
    const row = await ctx.db.get(id);
    if (!/^[a-f0-9]{64}$/.test(token)) throw new ConvexError('Pairing unavailable.');
    // Retired offers grant no access. A missing short-lived receipt is terminal,
    // allowing the source to dismiss its local fence without selecting an owner.
    if (!row) return { state: 'expired' };
    if (row.tokenHash !== (await identityDigest(token)))
      throw new ConvexError('Pairing unavailable.');
    return {
      state:
        row.state === 'completed'
          ? 'completed'
          : row.expiresAt <= Date.now()
            ? 'expired'
            : row.state === 'cancelled'
              ? 'cancelled'
              : 'pending',
    };
  },
});

export const linkedProviders = query({
  args: {},
  handler: async (ctx) => {
    const person = await currentPerson(ctx);
    const bindings = await ctx.db
      .query('personAuthBindings')
      .withIndex('person', (q) => q.eq('personId', person._id))
      .take(101);
    const access = await ctx.db
      .query('personAccess')
      .withIndex('person', (q) => q.eq('personId', person._id))
      .take(101);
    const users = [...new Set([...bindings, ...access].map((row) => row.authUserId))];
    if (users.length > 100) throw new ConvexError('Recovery access needs reconciliation.');
    const result = { google: false, apple: false };
    for (const userId of users) {
      const accounts = await ctx.runQuery(components.betterAuth.adapter.findMany, {
        model: 'account',
        where: [{ field: 'userId', value: userId }],
        paginationOpts: { numItems: 100, cursor: null },
      });
      for (const account of accounts.page)
        if (account.providerId === 'google') result.google = true;
        else if (account.providerId === 'apple') result.apple = true;
    }
    return result;
  },
});

export const groupMemberships = query({
  args: {},
  handler: async (ctx) =>
    (await restorePersonGroups(ctx, await currentPerson(ctx))).map((row) => ({
      linkId: row.linkId,
      groupKey: row.groupKey,
      memberName: row.memberName,
      administrator: Boolean(row.adminToken),
    })),
});
export const groupMembershipAccess = query({
  args: { linkId: v.id('personGroupLinks') },
  handler: async (ctx, { linkId }) => {
    const row = (await restorePersonGroups(ctx, await currentPerson(ctx))).find(
      (row) => row.linkId === linkId,
    );
    if (!row) throw new ConvexError('Select an owned group membership.');
    return row;
  },
});
