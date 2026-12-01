import { ownerMutation as mutation } from './ownerMutation';
import { sharedFriendHistory } from './socialPolicy';
import { ConvexError, v } from 'convex/values';
import { query, internalMutation } from './_generated/server';
import { paginationOptsValidator } from 'convex/server';
import { currentPerson } from './people';
import { SocialModel } from './socialModel';
import { SharedQueue } from './model';
import {
  cheerEvening as cheer,
  eveningSummaries,
  expireCheers,
  shareEvening,
  uncheerEvening as uncheer,
  unshareEvening,
} from './eveningModel';
import { expireOpenEvenings } from './openEveningModel';
/** Far beyond any one person's places; Explored counts the most recent this many. */
const VISITED_VENUE_LIMIT = 5000;

export const ghost = query({
  args: {},
  handler: async (ctx) => new SocialModel(ctx, await currentPerson(ctx)).ghostStatus(),
});
export const restrictGhost = mutation({
  args: {
    operationId: v.string(),
    mode: v.union(v.literal('tonight'), v.literal('indefinite')),
    occurredAt: v.number(),
    timeZone: v.string(),
  },
  handler: async (ctx, args) => new SocialModel(ctx, await currentPerson(ctx)).restrictGhost(args),
});
export const setGhost = mutation({
  args: {
    mode: v.union(v.literal('off'), v.literal('tonight'), v.literal('indefinite')),
    timeZone: v.string(),
    expectedRevision: v.number(),
  },
  handler: async (ctx, args) =>
    new SocialModel(ctx, await currentPerson(ctx)).setGhost(
      args.mode,
      args.timeZone,
      args.expectedRevision,
    ),
});
export const intent = query({
  args: {},
  handler: async (ctx) => {
    const row = await new SocialModel(ctx, await currentPerson(ctx)).ownIntent();
    return row && row.expiresAt > Date.now()
      ? {
          operationId: row.operationId,
          kind: row.kind,
          venueId: row.venueId ?? null,
          venueName: row.venueName ?? null,
          occurredAt: row.occurredAt,
          expiresAt: row.expiresAt,
          eta: row.eta ?? null,
        }
      : null;
  },
});
export const friendIntents = query({
  args: {},
  handler: async (ctx) => new SocialModel(ctx, await currentPerson(ctx)).friendIntents(),
});
export const setIntent = mutation({
  args: {
    operationId: v.string(),
    kind: v.union(v.literal('available'), v.literal('heading')),
    occurredAt: v.number(),
    timeZone: v.string(),
    privacyRevision: v.number(),
    ghostExceptionConfirmed: v.boolean(),
    venueId: v.optional(v.string()),
    eta: v.optional(v.number()),
  },
  handler: async (ctx, args) => new SocialModel(ctx, await currentPerson(ctx)).setIntent(args),
});
export const stopIntent = mutation({
  args: {},
  handler: async (ctx) => new SocialModel(ctx, await currentPerson(ctx)).stopIntent(),
});
export const finishIntent = mutation({
  args: { operationId: v.string() },
  handler: async (ctx, { operationId }) =>
    new SocialModel(ctx, await currentPerson(ctx)).finishIntent(operationId),
});
export const friends = query({
  args: {},
  handler: async (ctx) => new SocialModel(ctx, await currentPerson(ctx)).friends(),
});
export const presence = query({
  args: {},
  handler: async (ctx) => new SocialModel(ctx, await currentPerson(ctx)).presence(),
});
export const createFriendInvite = mutation({
  args: {},
  handler: async (ctx) => new SocialModel(ctx, await currentPerson(ctx)).createFriendInvite(),
});
export const revokeFriendInvite = mutation({
  args: { inviteId: v.id('friendInvites') },
  handler: async (ctx, { inviteId }) =>
    new SocialModel(ctx, await currentPerson(ctx)).revokeFriendInvite(inviteId),
});
export const acceptFriendInvite = mutation({
  args: { inviteId: v.id('friendInvites'), token: v.string(), confirm: v.literal(true) },
  handler: async (ctx, { inviteId, token }) =>
    new SocialModel(ctx, await currentPerson(ctx)).acceptFriendInvite(inviteId, token),
});
export const removeFriend = mutation({
  args: { otherId: v.id('people') },
  handler: async (ctx, { otherId }) =>
    new SocialModel(ctx, await currentPerson(ctx)).removeFriend(otherId),
});
export const setBlock = mutation({
  args: { otherId: v.id('people'), blocked: v.boolean(), label: v.optional(v.string()) },
  handler: async (ctx, args) =>
    new SocialModel(ctx, await currentPerson(ctx)).setBlock(args.otherId, args.blocked, args.label),
});
export const setMute = mutation({
  args: { otherId: v.id('people'), muted: v.boolean() },
  handler: async (ctx, args) =>
    new SocialModel(ctx, await currentPerson(ctx)).setMute(args.otherId, args.muted),
});
const checkInArgs = {
  operationId: v.string(),
  venueId: v.string(),
  occurredAt: v.number(),
  timeZone: v.string(),
  audience: v.union(v.literal('private'), v.literal('friends'), v.literal('group')),
  groupLinkId: v.optional(v.id('personGroupLinks')),
  groupAudience: v.optional(v.array(v.string())),
  groupEveningRevision: v.optional(v.number()),
  groupParticipationRevision: v.optional(v.number()),
  privacyRevision: v.number(),
  // A private record of where you were, e.g. arriving with a group. It never
  // becomes your live status, so it cannot replace what the group already sees.
  historyOnly: v.optional(v.boolean()),
};
export const groupChoice = query({
  args: { groupKey: v.union(v.string(), v.null()), memberId: v.optional(v.string()) },
  handler: async (ctx, { groupKey, memberId }) => {
    const person = await currentPerson(ctx);
    if (!groupKey) return null;
    return new SharedQueue(ctx).personGroupChoice(groupKey, person, memberId);
  },
});
export const checkIn = mutation({
  args: checkInArgs,
  handler: async (ctx, args) => new SocialModel(ctx, await currentPerson(ctx)).checkIn(args),
});
export const checkInPrivately = mutation({
  args: checkInArgs,
  handler: async (ctx, args) => {
    const model = new SocialModel(ctx, await currentPerson(ctx));
    await model.restrictVisit(args.operationId, false);
    return model.checkIn(args);
  },
});
export const leave = mutation({
  args: {},
  handler: async (ctx) => new SocialModel(ctx, await currentPerson(ctx)).leave(),
});
export const finishVisit = mutation({
  args: { operationId: v.string() },
  handler: async (ctx, { operationId }) =>
    new SocialModel(ctx, await currentPerson(ctx)).finishVisit(operationId),
});
export const correctVisit = mutation({
  args: {
    operationId: v.string(),
    visitId: v.id('visits'),
    expectedVenueId: v.string(),
    expectedOccurredAt: v.number(),
    venueId: v.string(),
    occurredAt: v.number(),
  },
  handler: async (ctx, args) => new SocialModel(ctx, await currentPerson(ctx)).correctVisit(args),
});
export const withdrawVisit = mutation({
  args: { visitId: v.id('visits'), remove: v.boolean() },
  handler: async (ctx, args) =>
    new SocialModel(ctx, await currentPerson(ctx)).withdrawVisit(args.visitId, args.remove),
});
export const restrictVisit = mutation({
  args: { operationId: v.string(), remove: v.boolean() },
  handler: async (ctx, args) =>
    new SocialModel(ctx, await currentPerson(ctx)).restrictVisit(args.operationId, args.remove),
});
export const reconcileVisits = query({
  args: { operationIds: v.array(v.string()) },
  handler: async (ctx, { operationIds }) => {
    const person = await currentPerson(ctx);
    if (operationIds.length > 100 || operationIds.some((id) => !id || id.length > 80))
      throw new ConvexError('Reconcile at most 100 visits.');
    const page = [];
    for (const operationId of [...new Set(operationIds)]) {
      const visit = await ctx.db
        .query('visits')
        .withIndex('operation', (q) => q.eq('ownerId', person._id).eq('operationId', operationId))
        .unique();
      if (visit)
        page.push({
          id: visit._id,
          operationId: visit.operationId,
          venueId: visit.venueId,
          venueName: visit.venueName,
          occurredAt: visit.occurredAt,
          timeZone: visit.night.timeZone,
          audience: visit.audience,
          endedAt: visit.endedAt ?? null,
        });
    }
    return { revision: person.visitRevision ?? 0, page };
  },
});
export const inbox = query({
  args: {},
  handler: async (ctx) => new SocialModel(ctx, await currentPerson(ctx)).inbox(),
});
export const readInbox = mutation({
  args: { id: v.id('socialInbox') },
  handler: async (ctx, { id }) => new SocialModel(ctx, await currentPerson(ctx)).readInbox(id),
});
export const readInboxItems = mutation({
  args: { ids: v.array(v.id('socialInbox')) },
  handler: async (ctx, { ids }) =>
    new SocialModel(ctx, await currentPerson(ctx)).readInboxItems(ids),
});
export const history = query({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, { paginationOpts }) => {
    const person = await currentPerson(ctx);
    if (paginationOpts.numItems > 50) throw new ConvexError('Read at most 50 visits at once.');
    const result = await ctx.db
      .query('visits')
      .withIndex('ownerTime', (q) => q.eq('ownerId', person._id))
      .order('desc')
      .paginate(paginationOpts);
    return {
      ...result,
      revision: person.visitRevision ?? 0,
      page: result.page.map((visit) => ({
        id: visit._id,
        operationId: visit.operationId,
        timeZone: visit.night.timeZone,
        venueId: visit.venueId,
        venueName: visit.venueName,
        occurredAt: visit.occurredAt,
        audience: visit.audience,
        endedAt: visit.endedAt ?? null,
      })),
    };
  },
});
export const places = query({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, { paginationOpts }) => {
    const person = await currentPerson(ctx);
    if (paginationOpts.numItems > 100) throw new ConvexError('Read at most 100 places at once.');
    return ctx.db
      .query('personalPlaces')
      .withIndex('ownerLast', (q) => q.eq('ownerId', person._id))
      .order('desc')
      .paginate(paginationOpts);
  },
});
/** Private: every place the person has been, as IDs only, for Explored. */
export const visitedVenues = query({
  args: {},
  handler: async (ctx) => {
    const person = await currentPerson(ctx);
    const places = await ctx.db
      .query('personalPlaces')
      .withIndex('ownerLast', (q) => q.eq('ownerId', person._id))
      .order('desc')
      .take(VISITED_VENUE_LIMIT);
    return places.map((place) => place.venueId);
  },
});
export const expire = internalMutation({
  args: {},
  handler: async (ctx) => {
    if (process.env.GAUTE_RESTORE_MODE === '1') return;
    const now = Date.now();
    await expireOpenEvenings(ctx, now);
    await expireCheers(ctx, now);
    for (const intent of await ctx.db
      .query('socialIntents')
      .withIndex('expiry', (q) => q.lte('expiresAt', now))
      .take(200))
      await ctx.db.delete(intent._id);
    for (const presence of await ctx.db
      .query('socialPresence')
      .withIndex('expiry', (q) => q.lte('expiresAt', now))
      .take(200))
      await ctx.db.delete(presence._id);
    for (const policy of await ctx.db
      .query('socialPolicies')
      .withIndex('expiry', (q) => q.gte('ghostUntil', 0).lte('ghostUntil', now))
      .take(200)) {
      await ctx.db.patch(policy._id, {
        ghost: 'off',
        ghostUntil: undefined,
        activePeriodId: undefined,
      });
      const person = await ctx.db.get(policy.ownerId);
      if (person) await ctx.db.patch(person._id, { privacyRevision: person.privacyRevision + 1 });
    }
  },
});

export const friendHistory = query({
  args: { personId: v.id('people') },
  handler: async (ctx, { personId }) =>
    sharedFriendHistory(ctx, (await currentPerson(ctx))._id, personId),
});

export const evenings = query({
  args: {},
  handler: async (ctx) => {
    const person = await currentPerson(ctx);
    const model = new SocialModel(ctx, person);
    const queue = new SharedQueue(ctx);
    return eveningSummaries(ctx, person, await model.friends(), Date.now(), (linkId, night) =>
      queue.eveningCompanions(linkId, person, night),
    );
  },
});
export const shareEveningWithFriends = mutation({
  args: { nightStartsAt: v.number() },
  handler: async (ctx, { nightStartsAt }) => {
    const person = await currentPerson(ctx);
    const ghost = await new SocialModel(ctx, person).ghostStatus();
    await shareEvening(ctx, person, nightStartsAt, ghost.mode === 'off');
  },
});
export const cheerEvening = mutation({
  args: { ownerId: v.id('people'), nightStartsAt: v.number() },
  handler: async (ctx, { ownerId, nightStartsAt }) => {
    const person = await currentPerson(ctx);
    const model = new SocialModel(ctx, person);
    const ghost = await model.ghostStatus();
    await cheer(ctx, person, await model.friends(), ownerId, nightStartsAt, ghost.mode === 'off');
  },
});
export const uncheerEvening = mutation({
  args: { ownerId: v.id('people'), nightStartsAt: v.number() },
  handler: async (ctx, { ownerId, nightStartsAt }) =>
    uncheer(ctx, await currentPerson(ctx), ownerId, nightStartsAt),
});
export const unshareEveningWithFriends = mutation({
  args: { nightStartsAt: v.number() },
  handler: async (ctx, { nightStartsAt }) =>
    unshareEvening(ctx, await currentPerson(ctx), nightStartsAt),
});
