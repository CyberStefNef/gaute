import { internalQuery } from './_generated/server';
// Operator-only, bounded and content-free: no owner IDs, tokens, venue trails,
// names, report text or invitation capabilities are returned or logged.
export const health = internalQuery({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const [reports, oldestReport, pushes, calendar, deletion, merges, rebuilds, retention] =
      await Promise.all([
        ctx.db
          .query('personReports')
          .withIndex('status', (q) => q.eq('status', 'open'))
          .take(101),
        ctx.db
          .query('personReports')
          .withIndex('status', (q) => q.eq('status', 'open'))
          .first(),
        ctx.db
          .query('socialPushJobs')
          .withIndex('due', (q) => q.lte('nextAt', now - 60000))
          .take(101),
        ctx.db
          .query('calendarEntries')
          .withIndex('due', (q) => q.eq('state', 'blocked'))
          .take(11),
        ctx.db
          .query('personDeletions')
          .withIndex('due', (q) => q.eq('state', 'blocked'))
          .take(2),
        ctx.db
          .query('identityMerges')
          .withIndex('due', (q) => q.eq('state', 'blocked'))
          .take(2),
        ctx.db
          .query('communityBuilds')
          .withIndex('state', (q) => q.eq('state', 'collecting').lt('startedAt', now - 15 * 60000))
          .take(2),
        ctx.db
          .query('retentionState')
          .withIndex('key', (q) => q.eq('key', 'abandoned-guests'))
          .unique(),
      ]);
    return {
      sampledAt: now,
      countsAreCapped: true,
      openReports: reports.length,
      oldestReportAgeMs: oldestReport ? Math.max(0, now - oldestReport.createdAt) : 0,
      pushOverdueByOneMinute: pushes.length,
      blockedCalendarEntries: calendar.length,
      blockedDeletions: deletion.length,
      blockedMerges: merges.length,
      overdueCommunityBuilds: rebuilds.length,
      retentionUncertaintyCount: retention?.uncertain ?? 0,
      retentionLastSweepAt: retention?.updatedAt ?? null,
      alerts: {
        moderation:
          reports.length > 100 ||
          Boolean(oldestReport && now - oldestReport.createdAt > 48 * 3600000),
        push: pushes.length > 100,
        calendar: calendar.length > 10,
        deletion: deletion.length > 0,
        merge: merges.length > 0,
        community: rebuilds.length > 0,
        retention: (retention?.uncertain ?? 0) > 0,
      },
    };
  },
});
