import { v, ConvexError } from 'convex/values';
import { query, internalMutation } from './_generated/server';
import { ownerMutation as mutation } from './ownerMutation';
import { currentPerson } from './people';
import { SharedQueue, type QueueHeaders } from './model';
import { QueueError } from './error';
import { stampGroupPublication } from './groupPrivacyPolicy';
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
async function call<T>(work: () => Promise<T>) {
  try {
    return await work();
  } catch (error) {
    if (error instanceof QueueError) throw new ConvexError(error.message);
    throw error;
  }
}
export const adopt = mutation({
  args: { memberships: v.array(v.object({ token: v.string(), memberToken: v.string() })) },
  handler: async (ctx, { memberships }) =>
    call(async () => {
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
    call(async () =>
      new SharedQueue(ctx).get(args.token, {
        ...args,
        viewerPerson: (await currentPerson(ctx))._id,
      }),
    ),
});
export const audience = query({
  args: credentials,
  handler: async (ctx, args) =>
    call(async () => {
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
    call(async () => {
      const person = await currentPerson(ctx),
        queue = new SharedQueue(ctx);
      if (args.privacyRevision !== person.privacyRevision)
        throw new ConvexError('Privacy changed. Review this group action.');
      if (args.memberToken) await queue.linkPerson(args.token, args.memberToken, person);
      else if (args.method !== 'member') throw new ConvexError('Prove group membership first.');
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
      const result =
        args.method === 'comeHere' ||
        args.method === 'viewShare' ||
        args.method === 'deleteMembership'
          ? await queue[args.method](args.token, auth)
          : await queue[args.method](args.token, args.input, auth);
      if (args.method === 'member') {
        const member = result as { memberId: string; memberToken: string };
        await queue.linkPerson(args.token, member.memberToken, person);
        return {
          ...member,
          snapshot: await queue.get(args.token, { ...auth, memberToken: member.memberToken }),
        };
      }
      if (
        args.method === 'deleteMembership' ||
        args.method === 'viewShare' ||
        (args.method === 'safety' && args.input?.action === 'report')
      )
        return result;
      return queue.get(args.token, auth);
    }),
});
export const paymentDetails = query({
  args: credentials,
  handler: async (ctx, args) =>
    call(async () => {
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
    call(async () => {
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
      if (process.env.GAUTE_SHARING_ENABLED !== '1' || person.suspendedAt !== undefined)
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
