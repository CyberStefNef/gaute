import { v, ConvexError } from 'convex/values';
import { query, internalMutation } from './_generated/server';
import { ownerMutation as mutation } from './ownerMutation';
import { currentPerson } from './people';
import { SharedQueue, type QueueHeaders } from './model';
import { QueueError } from './error';
import { stampGroupPublication } from './groupPrivacyPolicy';
import { assertRestoreAccess } from './privacyLedger';
import { insertSocialInbox } from './socialNotificationModel';
import { SocialModel } from './socialModel';
import { canReadSocialInbox } from './socialInboxPolicy';
import { sealPrivate, openPrivate } from './privateEnvelope';
import { resolveSocialNight } from '../src/lib/social-night';
import { sharingEnabled, assertPersonMayShare } from './sharingPolicy';
import { assertJoinAdmission } from './openEveningModel';
import type { QueryCtx } from './_generated/server';
const credentials = {
  eveningRevision: v.optional(v.number()),
  participationRevision: v.optional(v.number()),
  token: v.string(),
  memberToken: v.optional(v.string()),
  adminToken: v.optional(v.string()),
};
const methods = v.union(
  ...(
    [
      'lifecycle',
      'apply',
      'member',
      'viewShare',
      'presence',
      'comeHere',
      'notifications',
      'paymentRounds',
      'ratings',
      'routes',
      'safety',
      'deleteMembership',
    ] as const
  ).map((value) => v.literal(value)),
);
// Queue failures keep their status and rejected operations: the offline queue
// distinguishes conflicts, removal and retryable failures from them.
async function call<T>(ctx: Pick<QueryCtx, 'db'>, work: () => Promise<T>) {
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
/** Online actions carry a request identity so a lost response is never applied twice. */
const RECEIPTED = new Set(['paymentRounds', 'ratings', 'routes', 'comeHere', 'presence', 'safety']);
export const prepareCreate = mutation({
  args: {},
  handler: async (ctx) =>
    call(ctx, async () => {
      const person = await currentPerson(ctx);
      return new SharedQueue(ctx).prepareCreate(person._id);
    }),
});
export const create = mutation({
  args: {
    name: v.optional(v.string()),
    timeZone: v.optional(v.string()),
    preparation: v.optional(
      v.object({ token: v.string(), adminToken: v.string(), memberToken: v.string() }),
    ),
  },
  handler: async (ctx, args) =>
    call(ctx, async () => {
      const person = await currentPerson(ctx),
        queue = new SharedQueue(ctx);
      const result = await queue.create(args.name, args.preparation, person._id, args.timeZone);
      await queue.linkPerson(result.token, result.memberToken, person);
      return result;
    }),
});
export const prepareJoin = mutation({
  args: credentials,
  handler: async (ctx, args) =>
    call(ctx, async () => {
      await currentPerson(ctx);
      return new SharedQueue(ctx).prepareJoin(args.token);
    }),
});
export const adopt = mutation({
  args: { memberships: v.array(v.object({ token: v.string(), memberToken: v.string() })) },
  handler: async (ctx, { memberships }) =>
    call(ctx, async () => {
      if (memberships.length > 100) throw new ConvexError('Link at most 100 groups.');
      const person = await currentPerson(ctx),
        queue = new SharedQueue(ctx);
      for (const proof of memberships) {
        try {
          await queue.linkPerson(proof.token, proof.memberToken, person);
        } catch (error) {
          if (!(error instanceof QueueError && error.status === 404)) throw error;
        }
      }
      return { linked: true };
    }),
});
export const snapshot = query({
  args: credentials,
  handler: async (ctx, args) =>
    call(ctx, async () =>
      new SharedQueue(ctx).get(args.token, {
        ...args,
        viewerPerson: (await currentPerson(ctx))._id,
      }),
    ),
});
export const audience = query({
  args: credentials,
  handler: async (ctx, args) =>
    call(ctx, async () => {
      const person = await currentPerson(ctx),
        queue = new SharedQueue(ctx);
      const snapshot = await queue.get(args.token, { ...args, viewerPerson: person._id });
      return {
        members: snapshot.metadata.members.map((member) => ({ id: member.id, name: member.name })),
        privacyRevision: person.privacyRevision,
      };
    }),
});
export const perform = mutation({
  args: {
    ...credentials,
    method: methods,
    input: v.optional(v.any()),
    privacyRevision: v.number(),
    expectedAudience: v.optional(v.array(v.string())),
    exceptionConfirmed: v.optional(v.boolean()),
    reviewChanges: v.optional(v.boolean()),
    timeZone: v.string(),
  },
  handler: async (ctx, args) =>
    call(ctx, async () => {
      const person = await currentPerson(ctx),
        queue = new SharedQueue(ctx);
      if (args.privacyRevision !== person.privacyRevision)
        throw new ConvexError('Privacy changed. Review this group action.');
      // Leaving must not re-link a membership being erased, yet only its owner may
      // leave. A retry after a lost final response finds the membership gone.
      if (args.method === 'deleteMembership') {
        if (!args.memberToken) throw new ConvexError('Prove group membership first.');
        const owner = await queue.linkedPerson(args.token, args.memberToken);
        if (owner && owner !== person._id) throw new ConvexError('Use your own group identity.');
      } else if (args.memberToken) await queue.linkPerson(args.token, args.memberToken, person);
      else if (args.method !== 'member') throw new ConvexError('Prove group membership first.');
      else await assertJoinAdmission(ctx, args.token, person);
      if (args.exceptionConfirmed || args.reviewChanges) {
        const visible = await queue.get(args.token, { ...args, viewerPerson: person._id });
        const actual = visible.metadata.members.map((member) => member.id).sort();
        if (
          !args.expectedAudience ||
          JSON.stringify([...args.expectedAudience].sort()) !== JSON.stringify(actual)
        )
          throw new ConvexError('The group audience changed. Review again before sharing.');
      }
      const auth: QueueHeaders = {
        eveningRevision: args.eveningRevision,
        participationRevision: args.participationRevision,
        memberToken: args.memberToken,
        adminToken: args.adminToken,
        viewerPerson: person._id,
        ...(args.memberToken
          ? {
              socialActor: {
                personId: person._id,
                privacyRevision: person.privacyRevision,
                exceptionConfirmed: Boolean(args.exceptionConfirmed),
                reviewChanges: Boolean(args.reviewChanges),
                timeZone: args.timeZone,
              },
            }
          : {}),
      };
      const method = args.method;
      const work = () =>
        method === 'comeHere' || method === 'viewShare' || method === 'deleteMembership'
          ? queue[method](args.token, auth)
          : queue[method](args.token, args.input, auth);
      const result = RECEIPTED.has(method)
        ? await queue.withActionReceipt(args.token, args.input, auth, method, async () => {
            const value = await work();
            return method === 'comeHere' ? null : value;
          })
        : await work();
      if (args.method === 'member') {
        const member = result as { memberId: string; memberToken: string };
        await queue.linkPerson(args.token, member.memberToken, person);
        return {
          ...member,
          snapshot: await queue.get(args.token, { ...auth, memberToken: member.memberToken }),
        };
      }
      // Return the action's own result. Projecting the whole group here would add
      // every member's profile to this transaction and make concurrent activity
      // in one group conflict; clients read the snapshot with a separate query.
      return result ?? null;
    }),
});
export const paymentDetails = query({
  args: credentials,
  handler: async (ctx, args) =>
    call(ctx, async () => {
      const person = await currentPerson(ctx),
        queue = new SharedQueue(ctx);
      if (!args.memberToken) throw new ConvexError('Prove group membership first.');
      const proof = await queue.proveMembership(args.token, args.memberToken);
      const link = await ctx.db
        .query('personGroupLinks')
        .withIndex('groupMember', (q) =>
          q.eq('groupId', proof.groupId).eq('memberId', proof.memberId),
        )
        .unique();
      if (link?.personId !== person._id) throw new ConvexError('Use your own group identity.');
      const group = await ctx.db.get(proof.groupId);
      const raw = group?.metadata.paymentRounds;
      return {
        count: raw?.counts?.[proof.memberId] ?? 0,
        paidLast: raw?.lastPayment?.memberId === proof.memberId,
        privacyRevision: person.privacyRevision,
      };
    }),
});
export const sharePaymentDetails = mutation({
  args: {
    ...credentials,
    privacyRevision: v.number(),
    expectedAudience: v.array(v.string()),
    exceptionConfirmed: v.boolean(),
    timeZone: v.string(),
  },
  handler: async (ctx, args) =>
    call(ctx, async () => {
      const person = await currentPerson(ctx),
        queue = new SharedQueue(ctx);
      if (!args.memberToken) throw new ConvexError('Prove group membership first.');
      if (person.privacyRevision !== args.privacyRevision)
        throw new ConvexError('Privacy changed. Review this group action.');
      await queue.linkPerson(args.token, args.memberToken, person);
      const proof = await queue.proveMembership(args.token, args.memberToken);
      const link = await ctx.db
        .query('personGroupLinks')
        .withIndex('groupMember', (q) =>
          q.eq('groupId', proof.groupId).eq('memberId', proof.memberId),
        )
        .unique();
      const policy = await ctx.db
        .query('socialPolicies')
        .withIndex('owner', (q) => q.eq('ownerId', person._id))
        .unique();
      const ghost = Boolean(
        policy &&
        policy.ghost !== 'off' &&
        (policy.ghostUntil === undefined || policy.ghostUntil > Date.now()),
      );
      if (ghost && !args.exceptionConfirmed)
        throw new ConvexError('Confirm this group-only disclosure while Ghost mode is on.');
      if (!sharingEnabled() || person.suspendedAt !== undefined)
        throw new ConvexError('Sharing is paused.');
      const snapshot = await queue.get(args.token, { ...args, viewerPerson: person._id });
      if (
        JSON.stringify([...args.expectedAudience].sort()) !==
        JSON.stringify(snapshot.metadata.members.map((member) => member.id).sort())
      )
        throw new ConvexError('The group audience changed. Review again before sharing.');
      await stampGroupPublication(
        ctx,
        link!,
        person,
        ['payment'],
        [],
        ghost,
        false,
        snapshot.metadata.members
          .filter((member) => member.id !== proof.memberId)
          .map((member) => member.id),
        args.timeZone,
      );
      return { shared: true };
    }),
});

// Touch the indexed deadline so existing subscriptions re-evaluate their timestamp
// guards even when nobody opens the app. A cron recovers missed scheduled work.
export const expire = internalMutation({
  args: {},
  handler: async (ctx) => {
    if (process.env.GAUTE_RESTORE_MODE === '1') return;
    for (const link of await ctx.db
      .query('personGroupLinks')
      .withIndex('expiry', (q) => q.gt('nextExpiryAt', 0).lte('nextExpiryAt', Date.now()))
      .take(100)) {
      const fields = (link.publication as import('./groupPrivacyPolicy').GroupPublication).fields;
      const nextExpiryAt = Object.values(fields)
        .flatMap((mark) => (mark.expiresAt && mark.expiresAt > Date.now() ? [mark.expiresAt] : []))
        .sort((a, b) => a - b)[0];
      await ctx.db.patch(link._id, { nextExpiryAt });
    }
  },
});

// Capabilities stay encrypted at rest and are disclosed only to the addressed
// friend after an explicit Join action. Normal inbox queries return no secrets.
export const inviteFriends = mutation({
  args: {
    token: v.string(),
    memberToken: v.string(),
    invitees: v.array(v.id('people')),
    ghostExceptionConfirmed: v.boolean(),
    timeZone: v.string(),
  },
  handler: async (ctx, args) =>
    call(ctx, async () => {
      const person = await currentPerson(ctx),
        queue = new SharedQueue(ctx);
      assertPersonMayShare(person);
      if (!person.displayName.trim()) throw new ConvexError('Choose a display name first.');
      if (
        (await new SocialModel(ctx, person).ghostStatus()).mode !== 'off' &&
        !args.ghostExceptionConfirmed
      )
        throw new ConvexError('Confirm sharing while Ghost mode is on.');
      const proof = await queue.proveMembership(args.token, args.memberToken);
      if ((await queue.linkedPerson(args.token, args.memberToken)) !== person._id)
        throw new ConvexError('Membership ownership required.');
      const snapshot = await queue.get(args.token, {
        memberToken: args.memberToken,
        viewerPerson: person._id,
      });
      if (snapshot.metadata.eveningClosedAt || snapshot.metadata.leftTonight)
        throw new ConvexError('Tonight has ended.');
      const ids = [...new Set(args.invitees)];
      if (!ids.length || ids.length > 49) throw new ConvexError('Invite up to 49 other people.');
      const friends = await new SocialModel(ctx, person).friends();
      const links = await ctx.db
        .query('personGroupLinks')
        .withIndex('group', (q) => q.eq('groupId', proof.groupId))
        .take(51);
      const expiresAt = Math.min(
        Date.now() + 24 * 3600000,
        resolveSocialNight(Date.now(), args.timeZone).expiresAt,
      );
      const shareRevision = person.shareRevision + 1;
      await ctx.db.patch(person._id, { shareRevision });
      for (const recipientId of ids) {
        if (!friends.some((friend) => friend.id === recipientId))
          throw new ConvexError('An invitee is unavailable.');
        if (links.some((link) => link.personId === recipientId)) continue;
        const sourceKey = `group-invite:${proof.groupId}:${snapshot.metadata.eveningRevision ?? 1}:${person._id}`;
        const existing = await ctx.db
          .query('socialInbox')
          .withIndex('source', (q) => q.eq('recipientId', recipientId).eq('sourceKey', sourceKey))
          .unique();
        if (existing && (await canReadSocialInbox(ctx, recipientId, existing))) continue;
        const groupInvite = {
          ...proof,
          eveningRevision: snapshot.metadata.eveningRevision ?? 1,
          shareRevision,
          privacyRevision: person.privacyRevision,
          expiresAt,
          sealed: await sealPrivate(
            { token: args.token },
            `group-invite:${person._id}:${recipientId}:${proof.groupId}`,
          ),
        };
        if (existing)
          await ctx.db.patch(existing._id, {
            groupInvite,
            createdAt: Date.now(),
            readAt: undefined,
          });
        else
          await insertSocialInbox(ctx, {
            recipientId,
            actorId: person._id,
            kind: 'group-invite',
            sourceKey,
            groupInvite,
            createdAt: Date.now(),
          });
      }
    }),
});
export const openFriendInvitation = mutation({
  args: { id: v.id('socialInbox'), confirm: v.literal(true) },
  handler: async (ctx, { id }) =>
    call(ctx, async () => {
      const person = await currentPerson(ctx),
        row = await ctx.db.get(id);
      if (!row?.groupInvite || !(await canReadSocialInbox(ctx, person._id, row)))
        throw new ConvexError('Invite unavailable.');
      const value = await openPrivate<{ token: string }>(
        row.groupInvite.sealed,
        `group-invite:${row.actorId}:${person._id}:${row.groupInvite.groupId}`,
      );
      await ctx.db.patch(id, { readAt: Date.now() });
      return value;
    }),
});

export const declineFriendInvitation = mutation({
  args: { id: v.id('socialInbox') },
  handler: async (ctx, { id }) => {
    const person = await currentPerson(ctx),
      row = await ctx.db.get(id);
    if (!row || row.recipientId !== person._id || row.kind !== 'group-invite')
      throw new ConvexError('Invite unavailable.');
    await ctx.db.patch(id, { groupInvite: undefined, readAt: Date.now() });
  },
});
