import { defineTable } from 'convex/server';
import { v } from 'convex/values';

export const venueReportKind = v.union(v.literal('closed'), v.literal('prices'));

export const venueReportTables = {
  // One signed-in person's current report that a bar is closed or its prices
  // no longer match. Never a position: proximity is checked in memory only.
  venueReports: defineTable({
    venueId: v.string(),
    reporterId: v.id('people'),
    kind: venueReportKind,
    createdAt: v.number(),
  })
    .index('venueKind', ['venueId', 'kind', 'createdAt'])
    .index('reporter', ['reporterId', 'venueId', 'kind'])
    .index('reporterTime', ['reporterId', 'createdAt'])
    .index('created', ['createdAt']),
  // An operator's review outcome. Reports from before it no longer count.
  venueReportResolutions: defineTable({
    venueId: v.string(),
    kind: venueReportKind,
    outcome: v.union(v.literal('confirmed'), v.literal('still-right')),
    resolvedAt: v.number(),
  })
    .index('venueKind', ['venueId', 'kind', 'resolvedAt'])
    .index('resolved', ['resolvedAt']),
};
