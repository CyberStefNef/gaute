import { defineTable } from 'convex/server';
import { v } from 'convex/values';

export const personTables = {
  personalDataRequests: defineTable({
    ownerId: v.id('people'),
    operationId: v.string(),
    kind: v.union(v.literal('access'), v.literal('correction')),
    message: v.string(),
    state: v.union(v.literal('open'), v.literal('resolved')),
    createdAt: v.number(),
    response: v.optional(v.string()),
    resolvedAt: v.optional(v.number()),
  })
    .index('owner', ['ownerId', 'createdAt'])
    .index('operation', ['ownerId', 'operationId'])
    .index('state', ['state', 'createdAt']),
  personDeletions: defineTable({
    personId: v.id('people'),
    operationId: v.string(),
    receipt: v.string(),
    state: v.union(v.literal('pending'), v.literal('blocked'), v.literal('complete')),
    phase: v.string(),
    cursor: v.union(v.string(), v.null()),
    collection: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
    nextAt: v.number(),
    attempts: v.number(),
    externalStartedAt: v.optional(v.number()),
    problem: v.optional(v.string()),
    completedAt: v.optional(v.number()),
  })
    .index('person', ['personId'])
    .index('receipt', ['receipt'])
    .index('due', ['state', 'nextAt']),
  people: defineTable({
    lastActiveAt: v.optional(v.number()),
    displayName: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
    privacyRevision: v.number(),
    shareRevision: v.number(),
    deletedAt: v.optional(v.number()),
    suspendedAt: v.optional(v.number()),
    mergingAt: v.optional(v.number()),
    mergedInto: v.optional(v.id('people')),
    mergedAt: v.optional(v.number()),
    publicCutoff: v.optional(v.number()),
    visitRevision: v.optional(v.number()),
    liveStatusRevision: v.optional(v.number()),
    liveStatusAt: v.optional(v.number()),
  }).index('mergedInto', ['mergedInto']),
  personAuthBindings: defineTable({ authUserId: v.string(), personId: v.id('people') })
    .index('authUser', ['authUserId'])
    .index('person', ['personId']),
  personAuthLinks: defineTable({
    source: v.string(),
    target: v.string(),
    personId: v.id('people'),
    createdAt: v.number(),
  })
    .index('sourceTarget', ['source', 'target'])
    .index('person', ['personId']),
};
