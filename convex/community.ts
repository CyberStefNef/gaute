import { makeFunctionReference } from 'convex/server';
import { v, ConvexError } from 'convex/values';
import { query, internalMutation } from './_generated/server';
import { ownerMutation as mutation } from './ownerMutation';
import { currentPerson } from './people';
import { assertPersonMayShare } from './sharingPolicy';
import {
  collectionStart,
  setCommunityConsent,
  startCommunityBuild,
  advanceCommunityBuild,
  readCommunityPage,
  cleanupCommunity,
  readPopularRoutes,
} from './communityModel';
export const preference = query({
  args: {},
  handler: async (ctx) => {
    const owner = (await currentPerson(ctx))._id,
      consent = await ctx.db
        .query('communityConsent')
        .withIndex('owner', (q) => q.eq('ownerId', owner))
        .unique();
    return {
      enabled: consent?.enabled ?? false,
      available: true,
      collectionStart: collectionStart(),
      consentAt: consent?.consentAt ?? null,
      policy: 'all-time-v1',
    };
  },
});
export const consent = mutation({
  args: { enabled: v.boolean(), policy: v.string() },
  handler: async (ctx, args) => {
    const person = await currentPerson(ctx);
    if (args.enabled) assertPersonMayShare(person);
    await setCommunityConsent(ctx, person._id, args.enabled, args.policy);
  },
});
export const page = query({
  args: { cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, { cursor }) => {
    if (cursor && cursor.length > 5000) throw new ConvexError('Map page unavailable.');
    return readCommunityPage(ctx, cursor);
  },
});
export const popularRoutes = query({
  args: { city: v.string() },
  handler: async (ctx, { city }) => readPopularRoutes(ctx, city),
});
const continueRef = makeFunctionReference<'mutation'>('community:continueBuild');
export const continueBuild = internalMutation({
  args: { id: v.id('communityBuilds') },
  handler: async (ctx, { id }) => {
    if (process.env.GAUTE_RESTORE_MODE === '1') return;
    await advanceCommunityBuild(ctx, id);
    if ((await ctx.db.get(id))?.state === 'collecting')
      await ctx.scheduler.runAfter(0, continueRef, { id });
  },
});
export const build = internalMutation({
  args: {},
  handler: async (ctx) => {
    if (process.env.GAUTE_RESTORE_MODE === '1') return;
    const id = await startCommunityBuild(ctx);
    if (id) await ctx.scheduler.runAfter(0, continueRef, { id });
    await cleanupCommunity(ctx);
  },
});
