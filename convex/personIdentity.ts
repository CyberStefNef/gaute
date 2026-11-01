import { ConvexError } from 'convex/values';
import type { MutationCtx, QueryCtx } from './_generated/server';
import type { Id } from './_generated/dataModel';

type ReadCtx = Pick<QueryCtx, 'db'>;
type WriteCtx = Pick<MutationCtx, 'db'>;

// authUserId comes only from the auth component's live-session lookup. Public
// APIs must never pass a client-supplied subject/name/person ID as authority.
export async function personForSession(ctx: ReadCtx, authUserId: string, sessionId?: string) {
  const selected = sessionId
    ? await ctx.db
        .query('personSessions')
        .withIndex('session', (q) => q.eq('sessionId', sessionId))
        .unique()
    : null;
  if (selected && selected.authUserId !== authUserId)
    throw new ConvexError('Session ownership unavailable.');
  const binding = await ctx.db
    .query('personAuthBindings')
    .withIndex('authUser', (q) => q.eq('authUserId', authUserId))
    .unique();
  return selected?.personId ?? binding?.personId ?? null;
}
export async function findPerson(ctx: ReadCtx, authUserId: string, sessionId?: string) {
  const id = await personForSession(ctx, authUserId, sessionId);
  if (!id) return null;
  const person = await ctx.db.get(id);
  if (!person || person.deletedAt !== undefined) throw new ConvexError('Identity unavailable.');
  return person;
}

export async function ensurePerson(
  ctx: WriteCtx,
  authUserId: string,
  sessionId?: string,
): Promise<Id<'people'>> {
  const existing = await findPerson(ctx, authUserId, sessionId);
  if (existing) return existing._id;
  const now = Date.now();
  const personId = await ctx.db.insert('people', {
    displayName: '',
    createdAt: now,
    updatedAt: now,
    privacyRevision: 0,
    shareRevision: 0,
  });
  await ctx.db.insert('personAuthBindings', { authUserId, personId });
  return personId;
}

export async function grantPersonAccess(ctx: WriteCtx, authUserId: string, personId: Id<'people'>) {
  const existing = await ctx.db
    .query('personAccess')
    .withIndex('userPerson', (q) => q.eq('authUserId', authUserId).eq('personId', personId))
    .unique();
  if (!existing) {
    if (
      (
        await ctx.db
          .query('personAccess')
          .withIndex('user', (q) => q.eq('authUserId', authUserId))
          .take(11)
      ).length >= 10
    )
      throw new ConvexError('Profile limit reached. Resolve existing profiles first.');
    await ctx.db.insert('personAccess', { authUserId, personId, createdAt: Date.now() });
  }
}
export async function maySelectPerson(ctx: ReadCtx, authUserId: string, personId: Id<'people'>) {
  const binding = await ctx.db
    .query('personAuthBindings')
    .withIndex('authUser', (q) => q.eq('authUserId', authUserId))
    .unique();
  return (
    binding?.personId === personId ||
    Boolean(
      await ctx.db
        .query('personAccess')
        .withIndex('userPerson', (q) => q.eq('authUserId', authUserId).eq('personId', personId))
        .unique(),
    )
  );
}
export async function selectPerson(
  ctx: WriteCtx,
  authUserId: string,
  sessionId: string,
  personId: Id<'people'>,
  label?: string,
) {
  const person = await ctx.db.get(personId);
  if (
    !person ||
    person.deletedAt !== undefined ||
    person.mergingAt !== undefined ||
    Boolean(person.mergedInto) ||
    !(await maySelectPerson(ctx, authUserId, personId))
  )
    throw new ConvexError('Profile access unavailable.');
  const old = await ctx.db
    .query('personSessions')
    .withIndex('session', (q) => q.eq('sessionId', sessionId))
    .unique();
  if (old && old.authUserId !== authUserId) throw new ConvexError('Session ownership unavailable.');
  if (old)
    await ctx.db.patch(old._id, {
      personId,
      seenAt: Date.now(),
      label: (label ?? old?.label ?? 'Gaute device').slice(0, 60),
    });
  else {
    if (
      (
        await ctx.db
          .query('personSessions')
          .withIndex('user', (q) => q.eq('authUserId', authUserId))
          .take(101)
      ).length >= 100
    )
      throw new ConvexError('Device limit reached. Revoke an old session first.');
    await ctx.db.insert('personSessions', {
      sessionId,
      authUserId,
      personId,
      label: (label ?? 'Gaute device').slice(0, 60),
      createdAt: Date.now(),
      seenAt: Date.now(),
    });
  }
}

// Called only by Better Auth's verified anonymous/provider linking hook. Both
// owners survive a populated destination. Its new session keeps the source
// profile; the other profile is available through an explicit switch/merge.
export async function linkRecoveryAuth(
  ctx: WriteCtx,
  source: string,
  sourceSession: string,
  target: string,
  targetSession: string,
) {
  const from = await findPerson(ctx, source, sourceSession);
  if (!from) throw new ConvexError('Source ownership unavailable.');
  const prior = await findPerson(ctx, target);
  if (!prior) await ctx.db.insert('personAuthBindings', { authUserId: target, personId: from._id });
  await grantPersonAccess(ctx, target, from._id);
  await selectPerson(ctx, target, targetSession, from._id);
  return from._id;
}

export async function linkPersonAuth(ctx: WriteCtx, source: string, target: string) {
  if (!source || !target || source === target) throw new ConvexError('Invalid identity link.');
  const done = await ctx.db
    .query('personAuthLinks')
    .withIndex('sourceTarget', (q) => q.eq('source', source).eq('target', target))
    .unique();
  const from = await findPerson(ctx, source);
  if (!from) throw new ConvexError('Source ownership unavailable.');
  if (done) {
    if (done.personId !== from._id) throw new ConvexError('Identity link no longer applies.');
    return from._id;
  }
  const to = await findPerson(ctx, target);
  if (to && to._id !== from._id) throw new ConvexError('An explicit switch or merge is required.');
  if (!to) await ctx.db.insert('personAuthBindings', { authUserId: target, personId: from._id });
  await ctx.db.insert('personAuthLinks', {
    source,
    target,
    personId: from._id,
    createdAt: Date.now(),
  });
  return from._id;
}
