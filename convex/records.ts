import { v } from 'convex/values';
import { query } from './_generated/server';
import { ownerMutation as mutation } from './ownerMutation';
import { currentPerson } from './people';
import {
  ownAchievements,
  publicRecord as readPublicRecord,
  revokeAchievementShares,
  shareAchievement,
} from './achievementModel';
import { yearInReview } from './yearModel';
import { memoriesOn } from './memoryModel';

export const mine = query({
  args: {},
  handler: async (ctx) => ownAchievements(ctx, (await currentPerson(ctx))._id),
});
/** Private: only the person's own year. */
export const year = query({
  args: { year: v.number() },
  handler: async (ctx, { year }) => {
    if (!Number.isInteger(year) || year < 2020 || year > 2100) return null;
    return yearInReview(ctx, (await currentPerson(ctx))._id, year);
  },
});
/** Private: the person's own evenings on this night in earlier years. */
export const memories = query({
  args: { date: v.string() },
  handler: async (ctx, { date }) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return [];
    return memoriesOn(ctx, (await currentPerson(ctx))._id, date);
  },
});
export const share = mutation({
  args: { achievementId: v.id('achievements'), showVenues: v.boolean() },
  handler: async (ctx, { achievementId, showVenues }) =>
    shareAchievement(ctx, await currentPerson(ctx), achievementId, showVenues),
});
export const revoke = mutation({
  args: { achievementId: v.id('achievements') },
  handler: async (ctx, { achievementId }) =>
    revokeAchievementShares(ctx, await currentPerson(ctx), achievementId),
});
/** Public by design: the unguessable token is the capability. */
export const publicRecord = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => readPublicRecord(ctx, token),
});
