import { defineTable } from 'convex/server';
import { v } from 'convex/values';

export const calendarProjectionValidator = v.object({
  title: v.string(),
  location: v.optional(v.string()),
  url: v.string(),
  when: v.union(
    v.object({ kind: v.literal('date'), date: v.string(), timeZone: v.string() }),
    v.object({ kind: v.literal('time'), start: v.number(), end: v.number(), timeZone: v.string() }),
  ),
});
export const calendarProviderValidator = v.union(v.literal('google'), v.literal('apple'));
export const calendarTables = {
  calendarConsents: defineTable({
    ownerId: v.id('people'),
    authUserId: v.string(),
    sessionId: v.string(),
    stateHash: v.string(),
    verifier: v.optional(v.string()),
    grant: v.optional(v.string()),
    cleanupState: v.optional(
      v.union(v.literal('pending'), v.literal('done'), v.literal('blocked')),
    ),
    cleanupAttempts: v.optional(v.number()),
    cleanupNextAt: v.optional(v.number()),
    cleanupLeaseUntil: v.optional(v.number()),
    returnTo: v.union(v.literal('web'), v.literal('gaute'), v.literal('gaute-dev')),
    timeZone: v.string(),
    createdAt: v.number(),
    expiresAt: v.number(),
    phase: v.union(
      v.literal('pending'),
      v.literal('exchanging'),
      v.literal('grant-stored'),
      v.literal('creating-destination'),
      v.literal('destination-ready'),
      v.literal('connected'),
      v.literal('failed'),
    ),
    connectionId: v.optional(v.id('calendarConnections')),
    calendarId: v.optional(v.string()),
    destinationPending: v.optional(v.boolean()),
    failure: v.optional(
      v.union(
        v.literal('cancelled'),
        v.literal('expired'),
        v.literal('provider'),
        v.literal('setup-interrupted'),
        v.literal('account-mismatch'),
      ),
    ),
  })
    .index('state', ['stateHash'])
    .index('owner', ['ownerId', 'createdAt'])
    .index('expiry', ['expiresAt'])
    .index('phaseExpiry', ['phase', 'expiresAt'])
    .index('ownerPhase', ['ownerId', 'phase'])
    .index('ownerCleanup', ['ownerId', 'cleanupState'])
    .index('cleanupDue', ['cleanupState', 'cleanupNextAt']),
  calendarConnections: defineTable({
    ownerId: v.string(),
    credentialOwnerId: v.optional(v.string()),
    provider: calendarProviderValidator,
    calendarId: v.string(),
    credential: v.optional(v.string()),
    state: v.union(
      v.literal('connected'),
      v.literal('initializing'),
      v.literal('needsReconnect'),
      v.literal('disconnected'),
    ),
    generation: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
    disconnectPolicy: v.optional(v.union(v.literal('keep'), v.literal('remove'))),
    deletionPreparedAt: v.optional(v.number()),
  })
    .index('ownerProviderState', ['ownerId', 'provider', 'state'])
    .index('initialization', ['state']),
  calendarRevocations: defineTable({
    connectionId: v.id('calendarConnections'),
    generation: v.number(),
    ownerId: v.string(),
    credentialOwnerId: v.optional(v.string()),
    calendarId: v.string(),
    credential: v.optional(v.string()),
    state: v.union(v.literal('pending'), v.literal('done'), v.literal('blocked')),
    attempts: v.number(),
    nextAttemptAt: v.number(),
    leaseUntil: v.optional(v.number()),
  })
    .index('connection', ['connectionId', 'generation'])
    .index('ownerState', ['ownerId', 'state'])
    .index('due', ['state', 'nextAttemptAt']),
  calendarSources: defineTable({
    connectionId: v.id('calendarConnections'),
    eventKey: v.string(),
    revision: v.number(),
    sourceRevision: v.optional(v.number()),
    fingerprint: v.string(),
    suppressedRevision: v.optional(v.number()),
    currentEntry: v.id('calendarEntries'),
  })
    .index('source', ['connectionId', 'eventKey'])
    .index('entry', ['currentEntry']),
  calendarEntries: defineTable({
    connectionId: v.id('calendarConnections'),
    uid: v.string(),
    revision: v.number(),
    desired: v.union(v.null(), calendarProjectionValidator),
    state: v.union(
      v.literal('pending'),
      v.literal('synced'),
      v.literal('blocked'),
      v.literal('retired'),
    ),
    attempts: v.number(),
    nextAttemptAt: v.number(),
    reconcileAt: v.number(),
    retireAt: v.number(),
    appliedRevision: v.optional(v.number()),
    lastSuccessAt: v.optional(v.number()),
    lastError: v.optional(
      v.union(
        v.literal('retry'),
        v.literal('reconnect'),
        v.literal('conflict'),
        v.literal('unavailable'),
      ),
    ),
    lease: v.optional(v.object({ token: v.string(), expiresAt: v.number() })),
    scheduledJob: v.optional(v.id('_scheduled_functions')),
  })
    .index('due', ['state', 'nextAttemptAt'])
    .index('reconcile', ['state', 'reconcileAt'])
    .index('connection', ['connectionId'])
    .index('connectionState', ['connectionId', 'state'])
    .index('connectionSuccess', ['connectionId', 'lastSuccessAt']),
};
