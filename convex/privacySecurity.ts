import { v } from 'convex/values';
import { paginationOptsValidator } from 'convex/server';
import { internalQuery } from './_generated/server';
import { components } from './_generated/api';
// Restore the complete current application state, including private history.
// Partial replay of an old history snapshot against new merge ownership can
// corrupt operation namespaces or lose visits. This encrypted administrative
// checkpoint supersedes historical application tables; it is never a guest
// backup, identity recovery mechanism or public export. Maintenance is separate.
export const securityTables = [
  'people',
  'retentionState',
  'personAuthBindings',
  'personAuthLinks',
  'personAccess',
  'personSessions',
  'personGroupLinks',
  'personGroupVault',
  'personCloudState',
  'personCloudOperations',
  'groups',
  'groupCreations',
  'members',
  'operations',
  'friendships',
  'friendInvites',
  'personBlocks',
  'personMutes',
  'personDisclosureCutoffs',
  'socialPolicies',
  'eveningShares',
  'achievements',
  'achievementShares',
  'openEvenings',
  'joinRequests',
  'hiddenPeriods',
  'privacyOperations',
  'intentOperations',
  'socialOperations',
  'privateEvents',
  'eventGroupInvites',
  'eventMembers',
  'eventInvites',
  'eventReminders',
  'socialExceptions',
  'identityPairings',
  'identityMerges',
  'identityOperationAliases',
  'calendarConnections',
  'calendarConsents',
  'calendarRevocations',
  'calendarEntries',
  'calendarSources',
  'communityConsent',
  'socialNotificationPreferences',
  'socialDevices',
  'socialPushTokens',
  'personDeletions',
  'visits',
  'personalPlaces',
  'socialPresence',
  'socialIntents',
  'socialInbox',
  'personalDataRequests',
  'personReports',
  'communityLedger',
  'communityState',
  'communityBuilds',
  'communityContributors',
  'communityPoints',
  'communityRouteContributors',
  'communityRoutes',
  'socialPushJobs',
  'items',
  'rounds',
  'routes',
  'notifications',
  'contentReports',
  'venues',
  'pushSubscriptions',
  'pushDeliveries',
  'privacyLedger',
  'gameSessions',
  'gameViews',
  'gameBundles',
  'gameBundleCode',
  'gameCatalogue',
  'gameFailures',
  'eveningCheers',
  'eveningCheerAlerts',
] as const;
export const authSecurityModels = [
  'user',
  'session',
  'account',
  'verification',
  'twoFactor',
  'jwks',
  'rateLimit',
] as const;
export const page = internalQuery({
  args: {
    table: v.union(...securityTables.map((name) => v.literal(name))),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, { table, paginationOpts }) => {
    if (process.env.GAUTE_RESTORE_MODE !== '1' || paginationOpts.numItems > 100)
      throw Error('Export security state only behind the maintenance fence in bounded pages.');
    return ctx.db.query(table).paginate(paginationOpts);
  },
});
export const authPage = internalQuery({
  args: {
    model: v.union(...authSecurityModels.map((name) => v.literal(name))),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, { model, paginationOpts }) => {
    if (process.env.GAUTE_RESTORE_MODE !== '1' || paginationOpts.numItems > 100)
      throw Error('Export security state only behind the maintenance fence in bounded pages.');
    return ctx.runQuery(components.betterAuth.adapter.findMany, {
      model,
      where: [],
      paginationOpts,
    });
  },
});
