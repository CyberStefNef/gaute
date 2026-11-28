import { v } from 'convex/values';
import { internalMutation, internalQuery, query } from './_generated/server';
import type { QueryCtx } from './_generated/server';
import { ownerMutation as mutation } from './ownerMutation';
import { authComponent } from './auth';
import { currentPerson } from './people';
import { venueReportKind } from './venueReportSchema';
import {
  pendingVenueReports,
  reportVenue,
  resolveVenueReports,
  venueReportSummary,
  withdrawVenueReport,
} from './venueReportModel';

const position = v.object({
  latitude: v.number(),
  longitude: v.number(),
  accuracy: v.optional(v.union(v.number(), v.null())),
  approximate: v.optional(v.boolean()),
  timestamp: v.optional(v.number()),
});

// Guest (anonymous) sessions are free to create, so they never count as reporters.
async function isGuest(ctx: QueryCtx) {
  const user = await authComponent.getAuthUser(ctx);
  return user.isAnonymous === true;
}

export const report = mutation({
  args: { venueId: v.string(), kind: venueReportKind, position },
  handler: async (ctx, { venueId, kind, position }) =>
    reportVenue(ctx, await currentPerson(ctx), venueId, kind, position, await isGuest(ctx)),
});

export const withdraw = mutation({
  args: { venueId: v.string(), kind: venueReportKind },
  handler: async (ctx, { venueId, kind }) =>
    withdrawVenueReport(ctx, (await currentPerson(ctx))._id, venueId, kind),
});

/** Public: whether several people reported this bar, never who or how many. */
export const summary = query({
  args: { venueId: v.string() },
  handler: async (ctx, { venueId }) => {
    const person = await currentPerson(ctx).catch(() => null);
    const viewer = person ? { id: person._id, guest: await isGuest(ctx).catch(() => true) } : null;
    return venueReportSummary(ctx, venueId, viewer);
  },
});

/** Operators: `npx convex run venueReports:pending`. */
export const pending = internalQuery({
  args: {},
  handler: async (ctx) => pendingVenueReports(ctx),
});

/** Operators: record the review outcome after checking the bar. */
export const resolve = internalMutation({
  args: {
    venueId: v.string(),
    kind: venueReportKind,
    outcome: v.union(v.literal('confirmed'), v.literal('still-right')),
  },
  handler: async (ctx, { venueId, kind, outcome }) =>
    resolveVenueReports(ctx, venueId, kind, outcome),
});
