import { defineTable } from 'convex/server';
import { v } from 'convex/values';

export const socialNight = v.object({
  date: v.string(),
  timeZone: v.string(),
  startsAt: v.number(),
  expiresAt: v.number(),
});
export const socialTables = {
  personGroupLinks: defineTable({
    groupId: v.id('groups'),
    memberId: v.string(),
    personId: v.id('people'),
    createdAt: v.number(),
    publication: v.any(),
    nextExpiryAt: v.optional(v.number()),
  })
    .index('expiry', ['nextExpiryAt'])
    .index('groupMember', ['groupId', 'memberId'])
    .index('group', ['groupId'])
    .index('person', ['personId']),
  personDisclosureCutoffs: defineTable({
    ownerId: v.id('people'),
    viewerId: v.id('people'),
    shareRevision: v.number(),
  })
    .index('pair', ['ownerId', 'viewerId'])
    .index('owner', ['ownerId'])
    .index('viewer', ['viewerId']),
  personReports: defineTable({
    reporterId: v.id('people'),
    targetId: v.id('people'),
    operationId: v.string(),
    inputHash: v.string(),
    reason: v.union(
      v.literal('abuse'),
      v.literal('hate'),
      v.literal('impersonation'),
      v.literal('spam'),
      v.literal('other'),
    ),
    details: v.string(),
    eventId: v.optional(v.id('privateEvents')),
    eventEvidence: v.optional(v.object({ title: v.string(), note: v.string() })),
    nameEvidence: v.optional(v.string()),
    evidenceErasedAt: v.optional(v.number()),
    createdAt: v.number(),
    status: v.union(v.literal('open'), v.literal('resolved')),
    resolvedAt: v.optional(v.number()),
    resolution: v.optional(v.union(v.literal('dismiss'), v.literal('suspend-sharing'))),
  })
    .index('operation', ['reporterId', 'operationId'])
    .index('evidenceRetention', ['status', 'evidenceErasedAt', 'createdAt'])
    .index('target', ['targetId'])
    .index('reporter', ['reporterId', 'createdAt'])
    .index('status', ['status', 'createdAt'])
    .index('resolved', ['status', 'resolvedAt']),
  socialIntents: defineTable({
    ownerId: v.id('people'),
    operationId: v.string(),
    kind: v.union(v.literal('available'), v.literal('heading')),
    occurredAt: v.number(),
    expiresAt: v.number(),
    night: socialNight,
    shareRevision: v.number(),
    privacyRevision: v.number(),
    exception: v.boolean(),
    venueId: v.optional(v.string()),
    venueName: v.optional(v.string()),
    eta: v.optional(v.number()),
  })
    .index('owner', ['ownerId'])
    .index('expiry', ['expiresAt']),
  intentOperations: defineTable({
    ownerId: v.id('people'),
    operationId: v.string(),
    inputHash: v.optional(v.string()),
    stoppedAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index('operation', ['ownerId', 'operationId'])
    .index('ownerCreated', ['ownerId', 'createdAt']),
  privacyOperations: defineTable({
    ownerId: v.id('people'),
    operationId: v.string(),
    inputHash: v.string(),
    createdAt: v.number(),
  })
    .index('operation', ['ownerId', 'operationId'])
    .index('owner', ['ownerId']),
  friendInvites: defineTable({
    ownerId: v.id('people'),
    tokenHash: v.string(),
    expiresAt: v.number(),
    createdAt: v.number(),
    // Retained for records created before reusable invitations.
    claimedBy: v.optional(v.id('people')),
    acceptedCount: v.optional(v.number()),
    revokedAt: v.optional(v.number()),
  }).index('owner', ['ownerId', 'createdAt']),
  friendships: defineTable({
    pair: v.string(),
    left: v.id('people'),
    right: v.id('people'),
    leftCutoff: v.number(),
    rightCutoff: v.number(),
    state: v.union(v.literal('accepted'), v.literal('removed')),
    acceptedAt: v.number(),
    updatedAt: v.number(),
  })
    .index('pair', ['pair'])
    .index('left', ['left', 'state'])
    .index('right', ['right', 'state']),
  personBlocks: defineTable({
    label: v.optional(v.string()),
    ownerId: v.id('people'),
    otherId: v.id('people'),
    createdAt: v.number(),
  })
    .index('pair', ['ownerId', 'otherId'])
    .index('owner', ['ownerId'])
    .index('other', ['otherId']),
  personMutes: defineTable({ ownerId: v.id('people'), otherId: v.id('people') })
    .index('pair', ['ownerId', 'otherId'])
    .index('other', ['otherId']),
  socialPolicies: defineTable({
    ownerId: v.id('people'),
    ghost: v.union(v.literal('off'), v.literal('tonight'), v.literal('indefinite')),
    ghostUntil: v.optional(v.number()),
    activePeriodId: v.optional(v.id('hiddenPeriods')),
    groupHiddenPeriods: v.optional(v.array(v.object({ startsAt: v.number(), endsAt: v.number() }))),
    lastRestrictionRevision: v.optional(v.number()),
    night: v.optional(socialNight),
  })
    .index('owner', ['ownerId'])
    .index('expiry', ['ghostUntil']),
  hiddenPeriods: defineTable({ ownerId: v.id('people'), startsAt: v.number(), endsAt: v.number() })
    .index('ownerStart', ['ownerId', 'startsAt'])
    .index('ownerEnd', ['ownerId', 'endsAt']),
  visits: defineTable({
    ownerId: v.id('people'),
    operationId: v.string(),
    inputHash: v.string(),
    venueId: v.string(),
    venueName: v.string(),
    occurredAt: v.number(),
    receivedAt: v.number(),
    endedAt: v.optional(v.number()),
    night: socialNight,
    audience: v.union(v.literal('private'), v.literal('friends'), v.literal('group')),
    groupLinkId: v.optional(v.id('personGroupLinks')),
    sharedAt: v.optional(v.number()),
    shareRevision: v.number(),
    withdrawnAt: v.optional(v.number()),
  })
    .index('ownerAudienceRevision', ['ownerId', 'audience', 'shareRevision'])
    .index('ownerTime', ['ownerId', 'occurredAt'])
    .index('operation', ['ownerId', 'operationId'])
    .index('ownerVenueTime', ['ownerId', 'venueId', 'occurredAt']),
  socialOperations: defineTable({
    ownerId: v.id('people'),
    operationId: v.string(),
    inputHash: v.optional(v.string()),
    state: v.union(v.literal('applied'), v.literal('withdrawn'), v.literal('deleted')),
    visitId: v.optional(v.id('visits')),
    eventRevision: v.optional(v.number()),
    scheduleRevision: v.optional(v.number()),
    createdAt: v.number(),
    endedAt: v.optional(v.number()),
  })
    .index('operation', ['ownerId', 'operationId'])
    .index('owner', ['ownerId']),
  personalPlaces: defineTable({
    ownerId: v.id('people'),
    venueId: v.string(),
    venueName: v.string(),
    firstVisitAt: v.number(),
    lastVisitAt: v.number(),
    visits: v.number(),
    // Filled from the venue index when achievements are refreshed.
    city: v.optional(v.string()),
  })
    .index('ownerVenue', ['ownerId', 'venueId'])
    .index('ownerLast', ['ownerId', 'lastVisitAt']),
  // A member's explicit choice to show friends their own stops from a finished
  // group evening. Group check-ins otherwise stay visible only to that group.
  eveningShares: defineTable({
    ownerId: v.id('people'),
    nightStartsAt: v.number(),
    nightExpiresAt: v.number(),
    shareRevision: v.number(),
    createdAt: v.number(),
  }).index('owner', ['ownerId', 'nightStartsAt']),
  // A friend's "Cheers" on an evening they may see. One per friend and evening;
  // removed by undoing it, unfriending, blocking or deletion, and after a week.
  eveningCheers: defineTable({
    ownerId: v.id('people'),
    nightStartsAt: v.number(),
    cheererId: v.id('people'),
    createdAt: v.number(),
  })
    .index('ownerNight', ['ownerId', 'nightStartsAt', 'cheererId'])
    .index('cheerer', ['cheererId', 'ownerId'])
    .index('night', ['nightStartsAt']),
  // That an evening's first cheer was announced, so undoing and cheering again
  // never pushes twice. Names only the owner; expires with the evening's cheers.
  eveningCheerAlerts: defineTable({
    ownerId: v.id('people'),
    nightStartsAt: v.number(),
  })
    .index('ownerNight', ['ownerId', 'nightStartsAt'])
    .index('night', ['nightStartsAt']),
  // Exploration achievements only: never drinks, money, streaks or rankings.
  achievements: defineTable({
    ownerId: v.id('people'),
    kind: v.union(
      v.literal('night-record'),
      v.literal('milestone'),
      v.literal('first-city'),
      v.literal('route-completed'),
    ),
    key: v.string(),
    value: v.number(),
    nightStartsAt: v.optional(v.number()),
    nightExpiresAt: v.optional(v.number()),
    nightDate: v.optional(v.string()),
    city: v.optional(v.string()),
    occurredAt: v.number(),
    createdAt: v.number(),
  })
    .index('ownerKey', ['ownerId', 'key'])
    .index('ownerKind', ['ownerId', 'kind', 'value'])
    .index('owner', ['ownerId', 'createdAt']),
  // A revocable public link to one achievement. Only the token's hash is kept.
  achievementShares: defineTable({
    ownerId: v.id('people'),
    achievementId: v.id('achievements'),
    tokenHash: v.string(),
    showVenues: v.boolean(),
    createdAt: v.number(),
    revokedAt: v.optional(v.number()),
  })
    .index('token', ['tokenHash'])
    .index('owner', ['ownerId', 'createdAt'])
    .index('achievement', ['achievementId', 'revokedAt']),
  // A host's choice to let friends, or anyone in the city, join tonight's
  // evening. The group capability is sealed and released only to someone the
  // host's choice admits: a friend, or a stranger the host approved.
  openEvenings: defineTable({
    groupId: v.id('groups'),
    hostId: v.id('people'),
    visibility: v.union(v.literal('friends'), v.literal('public')),
    city: v.string(),
    eveningRevision: v.number(),
    sealed: v.string(),
    expiresAt: v.number(),
    createdAt: v.number(),
  })
    .index('group', ['groupId'])
    .index('host', ['hostId'])
    .index('city', ['visibility', 'city', 'expiresAt'])
    .index('expiry', ['expiresAt']),
  joinRequests: defineTable({
    openEveningId: v.id('openEvenings'),
    groupId: v.id('groups'),
    hostId: v.id('people'),
    requesterId: v.id('people'),
    state: v.union(v.literal('pending'), v.literal('approved'), v.literal('declined')),
    createdAt: v.number(),
    decidedAt: v.optional(v.number()),
    /** An approval admits once: a removed guest cannot rejoin with it. */
    claimedAt: v.optional(v.number()),
    expiresAt: v.number(),
  })
    .index('evening', ['openEveningId', 'state'])
    .index('pair', ['openEveningId', 'requesterId'])
    .index('requester', ['requesterId', 'state'])
    .index('host', ['hostId'])
    .index('expiry', ['expiresAt']),
  socialPresence: defineTable({
    ownerId: v.id('people'),
    visitId: v.id('visits'),
    occurredAt: v.number(),
    expiresAt: v.number(),
  })
    .index('owner', ['ownerId'])
    .index('expiry', ['expiresAt']),
  socialInbox: defineTable({
    recipientId: v.id('people'),
    actorId: v.id('people'),
    kind: v.union(
      v.literal('check-in'),
      v.literal('event-reminder'),
      v.literal('event-response'),
      v.literal('friend-accepted'),
      v.literal('event-invite'),
      v.literal('group-invite'),
      v.literal('event-update'),
      v.literal('join-request'),
      v.literal('join-approved'),
      v.literal('join-declined'),
      v.literal('cheer'),
    ),
    sourceKey: v.string(),
    visitId: v.optional(v.id('visits')),
    eventRevision: v.optional(v.number()),
    scheduleRevision: v.optional(v.number()),
    eventId: v.optional(v.id('privateEvents')),
    joinRequestId: v.optional(v.id('joinRequests')),
    groupInvite: v.optional(
      v.object({
        groupId: v.id('groups'),
        memberId: v.string(),
        eveningRevision: v.number(),
        shareRevision: v.number(),
        privacyRevision: v.number(),
        expiresAt: v.number(),
        sealed: v.string(),
      }),
    ),
    createdAt: v.number(),
    readAt: v.optional(v.number()),
  })
    .index('actor', ['actorId'])
    .index('recipient', ['recipientId', 'createdAt'])
    .index('source', ['recipientId', 'sourceKey']),
};
