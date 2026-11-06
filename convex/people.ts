import { assertRestoreAccess } from './privacyLedger';
import { ConvexError, v } from 'convex/values';
import { mutation, query, internalMutation } from './_generated/server';
import { ownerMutation } from './ownerMutation';
import { assertNotRestoring, authComponent } from './auth';
import { safeSharedText, SHARED_CONTENT_ERROR } from '../src/lib/content-safety';
import {
  ensurePerson,
  findPerson,
  linkPersonAuth,
  linkRecoveryAuth,
  selectPerson,
} from './personIdentity';
import type { MutationCtx, QueryCtx } from './_generated/server';

// One function call has one identity: resolve its live auth session once, even
// when a wrapper and its handler both need the person. The person document is
// still read fresh, so writes earlier in the same transaction are never stale.
const authUsers = new WeakMap<object, ReturnType<typeof authComponent.getAuthUser>>();
function authUser(ctx: QueryCtx | MutationCtx) {
  let user = authUsers.get(ctx);
  if (!user) {
    user = authComponent.getAuthUser(ctx);
    authUsers.set(ctx, user);
    user.catch(() => authUsers.delete(ctx));
  }
  return user;
}
export async function currentPerson(ctx: QueryCtx | MutationCtx) {
  await assertRestoreAccess(ctx);
  assertNotRestoring();
  // Unlike merely reading the JWT subject, this also checks the current session
  // and user in the auth component, rejecting revoked or expired sessions.
  const user = await authUser(ctx);
  const identity = await ctx.auth.getUserIdentity();
  const person = await findPerson(
    ctx,
    user._id,
    typeof identity?.sessionId === 'string' ? identity.sessionId : undefined,
  );
  if (person?.mergingAt !== undefined)
    throw new ConvexError('Identity merge is in progress. Your records remain preserved.');
  if (!person) throw new ConvexError('Initialize your guest identity first.');
  return person;
}
export const ensure = mutation({
  args: {},
  handler: async (ctx) => {
    await assertRestoreAccess(ctx);
    assertNotRestoring();
    const user = await authComponent.getAuthUser(ctx);
    const identity = await ctx.auth.getUserIdentity();
    const sessionId = typeof identity?.sessionId === 'string' ? identity.sessionId : undefined;
    const personId = await ensurePerson(ctx, user._id, sessionId);
    if (sessionId) await selectPerson(ctx, user._id, sessionId, personId);
    const person = (await ctx.db.get(personId))!;
    if ((person.lastActiveAt ?? 0) < Date.now() - 3600000)
      await ctx.db.patch(personId, { lastActiveAt: Date.now() });
    return personId;
  },
});
export const heartbeat = ownerMutation({
  args: {},
  handler: async (ctx) => {
    const person = await currentPerson(ctx);
    if ((person.lastActiveAt ?? 0) < Date.now() - 3600000)
      await ctx.db.patch(person._id, { lastActiveAt: Date.now() });
  },
});
export const me = query({
  args: {},
  handler: async (ctx) => {
    const person = await currentPerson(ctx);
    return {
      id: person._id,
      displayName: person.displayName,
      privacyRevision: person.privacyRevision,
      sharingSuspended: person.suspendedAt !== undefined,
    };
  },
});
export const setName = ownerMutation({
  args: { displayName: v.string() },
  handler: async (ctx, { displayName }) => {
    const person = await currentPerson(ctx);
    const name = displayName.normalize('NFC').trim().replace(/\s+/g, ' ');
    if (!name || name.length > 40 || /[\u0000-\u001f\u007f]/.test(name))
      throw new ConvexError('Use a name of 1–40 characters.');
    if (!safeSharedText(name)) throw new ConvexError(SHARED_CONTENT_ERROR);
    await ctx.db.patch(person._id, { displayName: name, updatedAt: Date.now() });
  },
});
export const linkAuthUsers = internalMutation({
  args: { source: v.string(), target: v.string() },
  handler: async (ctx, { source, target }) => {
    await assertRestoreAccess(ctx);
    assertNotRestoring();
    return linkPersonAuth(ctx, source, target);
  },
});
export const linkRecoveryUsers = internalMutation({
  args: {
    source: v.string(),
    sourceSession: v.string(),
    target: v.string(),
    targetSession: v.string(),
  },
  handler: async (ctx, args) =>
    linkRecoveryAuth(ctx, args.source, args.sourceSession, args.target, args.targetSession),
});
