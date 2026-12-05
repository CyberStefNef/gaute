import { defineTable } from 'convex/server';
import { v } from 'convex/values';
export const communityTables = {
  communityConsent: defineTable({
    ownerId: v.id('people'),
    enabled: v.boolean(),
    generation: v.number(),
    consentAt: v.number(),
    policy: v.literal('all-time-v1'),
  }).index('owner', ['ownerId']),
  communityLedger: defineTable({
    ownerId: v.id('people'),
    visitId: v.id('visits'),
    venueId: v.string(),
    occurredAt: v.number(),
    generation: v.number(),
  })
    .index('owner', ['ownerId'])
    .index('visit', ['visitId']),
  communityState: defineTable({
    key: v.literal('all-time'),
    epoch: v.number(),
    cleanupCursor: v.optional(v.union(v.string(), v.null())),
    activeBuild: v.optional(v.id('communityBuilds')),
    publishedBuild: v.optional(v.id('communityBuilds')),
  }).index('key', ['key']),
  communityBuilds: defineTable({
    epoch: v.number(),
    startedAt: v.number(),
    coveredFrom: v.number(),
    coveredUntil: v.number(),
    cursor: v.union(v.string(), v.null()),
    state: v.union(v.literal('collecting'), v.literal('published'), v.literal('retired')),
  }).index('state', ['state', 'startedAt']),
  communityContributors: defineTable({
    buildId: v.id('communityBuilds'),
    venueId: v.string(),
    ownerId: v.id('people'),
  })
    .index('pair', ['buildId', 'venueId', 'ownerId'])
    .index('build', ['buildId'])
    .index('owner', ['ownerId']),
  communityPoints: defineTable({
    buildId: v.id('communityBuilds'),
    venueId: v.string(),
    contributors: v.number(),
  })
    .index('venue', ['buildId', 'venueId'])
    .index('build', ['buildId']),
  // Ordered sequences of two to four bars from one contributor's evening,
  // built with the heatmap and published under the same contributor threshold.
  communityRouteContributors: defineTable({
    buildId: v.id('communityBuilds'),
    routeKey: v.string(),
    ownerId: v.id('people'),
  })
    .index('pair', ['buildId', 'routeKey', 'ownerId'])
    .index('build', ['buildId'])
    .index('owner', ['ownerId']),
  communityRoutes: defineTable({
    buildId: v.id('communityBuilds'),
    routeKey: v.string(),
    venueIds: v.array(v.string()),
    // Every stop is in this city; routes are listed by the city chosen in the app.
    city: v.optional(v.string()),
    contributors: v.number(),
  })
    .index('route', ['buildId', 'routeKey'])
    .index('build', ['buildId', 'contributors'])
    .index('city', ['buildId', 'city', 'contributors']),
};
