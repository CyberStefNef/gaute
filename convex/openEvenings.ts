import { v, ConvexError } from 'convex/values';
import { query } from './_generated/server';
import { ownerMutation as mutation } from './ownerMutation';
import { currentPerson } from './people';
import { submitPersonReport } from './socialSafetyModel';
import {
  blockGuest,
  decideJoinRequest,
  eveningVisibility,
  friendsOpenEvenings,
  joinOpenEvening,
  publicOpenEvenings,
  reportEvidence,
  requestToJoin,
  setEveningVisibility,
} from './openEveningModel';

const visibility = v.union(v.literal('closed'), v.literal('friends'), v.literal('public'));

export const status = query({
  args: { token: v.string(), memberToken: v.string() },
  handler: async (ctx, { token, memberToken }) =>
    eveningVisibility(ctx, await currentPerson(ctx), token, memberToken),
});
export const setVisibility = mutation({
  args: { token: v.string(), memberToken: v.string(), visibility, city: v.string() },
  handler: async (ctx, args) => setEveningVisibility(ctx, await currentPerson(ctx), args),
});
export const blockGuestPerson = mutation({
  args: { token: v.string(), memberToken: v.string(), memberId: v.string() },
  handler: async (ctx, args) => blockGuest(ctx, await currentPerson(ctx), args),
});
export const friends = query({
  args: {},
  handler: async (ctx) => friendsOpenEvenings(ctx, await currentPerson(ctx)),
});
export const nearby = query({
  args: { city: v.string() },
  handler: async (ctx, { city }) => publicOpenEvenings(ctx, await currentPerson(ctx), city),
});
export const join = mutation({
  args: { id: v.id('openEvenings') },
  handler: async (ctx, { id }) => joinOpenEvening(ctx, await currentPerson(ctx), id),
});
export const requestJoin = mutation({
  args: { id: v.id('openEvenings') },
  handler: async (ctx, { id }) => requestToJoin(ctx, await currentPerson(ctx), id),
});
export const decide = mutation({
  args: { requestId: v.id('joinRequests'), approve: v.boolean() },
  handler: async (ctx, { requestId, approve }) =>
    decideJoinRequest(ctx, await currentPerson(ctx), requestId, approve),
});
/** Reports a public evening's host without disclosing who they are. */
export const report = mutation({
  args: {
    operationId: v.string(),
    id: v.id('openEvenings'),
    reason: v.union(
      v.literal('abuse'),
      v.literal('hate'),
      v.literal('impersonation'),
      v.literal('spam'),
      v.literal('other'),
    ),
    details: v.string(),
  },
  handler: async (ctx, { id, ...args }) => {
    const person = await currentPerson(ctx),
      row = await ctx.db.get(id);
    if (!row || row.visibility !== 'public') throw new ConvexError('Report target unavailable.');
    await submitPersonReport(ctx, person, {
      ...args,
      targetId: row.hostId,
      publicEvening: await reportEvidence(ctx, row),
    });
  },
});
