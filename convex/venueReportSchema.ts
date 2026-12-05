import { defineTable } from 'convex/server';
import { v } from 'convex/values';

export const venueReportTables = {
  // One signed-in person's current report that a bar is closed. Never a
  // position: proximity is checked in memory only.
  venueReports: defineTable({
    venueId: v.string(),
    reporterId: v.id('people'),
    createdAt: v.number(),
  })
    .index('venue', ['venueId', 'createdAt'])
    .index('reporter', ['reporterId', 'venueId'])
    .index('reporterTime', ['reporterId', 'createdAt'])
    .index('created', ['createdAt']),
  // An operator's review outcome. Reports from before it no longer count.
  venueReportResolutions: defineTable({
    venueId: v.string(),
    outcome: v.union(v.literal('confirmed'), v.literal('still-right')),
    resolvedAt: v.number(),
  })
    .index('venue', ['venueId', 'resolvedAt'])
    .index('resolved', ['resolvedAt']),
};
