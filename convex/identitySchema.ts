import { defineTable } from 'convex/server';
import { v } from 'convex/values';

export const identityTables = {
  identityOperationAliases: defineTable({
    ownerId: v.id('people'),
    operationId: v.string(),
    originalOperationId: v.string(),
    createdAt: v.number(),
  })
    .index('operation', ['ownerId', 'operationId'])
    .index('owner', ['ownerId']),
  identityMerges: defineTable({
    sourceId: v.id('people'),
    targetId: v.id('people'),
    authUserId: v.string(),
    sessionId: v.string(),
    privacy: v.any(),
    operationId: v.string(),
    previewHash: v.string(),
    phase: v.number(),
    cursor: v.union(v.string(), v.null()),
    state: v.union(v.literal('pending'), v.literal('blocked'), v.literal('complete')),
    createdAt: v.number(),
    updatedAt: v.number(),
    completedAt: v.optional(v.number()),
    attempts: v.number(),
    nextAt: v.number(),
  })
    .index('operation', ['authUserId', 'operationId'])
    .index('source', ['sourceId'])
    .index('target', ['targetId'])
    .index('due', ['state', 'nextAt']),

  personAccess: defineTable({
    authUserId: v.string(),
    personId: v.id('people'),
    createdAt: v.number(),
  })
    .index('userPerson', ['authUserId', 'personId'])
    .index('user', ['authUserId'])
    .index('person', ['personId']),
  personSessions: defineTable({
    sessionId: v.string(),
    authUserId: v.string(),
    personId: v.id('people'),
    label: v.string(),
    createdAt: v.number(),
    seenAt: v.number(),
  })
    .index('session', ['sessionId'])
    .index('person', ['personId'])
    .index('user', ['authUserId'])
    .index('seen', ['seenAt']),
  identityPairings: defineTable({
    sourcePersonId: v.id('people'),
    sourceUserId: v.string(),
    sourceSessionId: v.string(),
    tokenHash: v.string(),
    mode: v.union(v.literal('transfer'), v.literal('sync')),
    state: v.union(
      v.literal('offered'),
      v.literal('claimed'),
      v.literal('approved'),
      v.literal('completed'),
      v.literal('cancelled'),
    ),
    createdAt: v.number(),
    expiresAt: v.number(),
    targetUserId: v.optional(v.string()),
    targetSessionId: v.optional(v.string()),
    targetPersonId: v.optional(v.id('people')),
    confirmation: v.optional(v.string()),
  })
    .index('source', ['sourcePersonId', 'createdAt'])
    .index('target', ['targetPersonId'])
    .index('expiry', ['expiresAt']),
  personGroupVault: defineTable({
    personId: v.id('people'),
    linkId: v.id('personGroupLinks'),
    sealed: v.string(),
    revision: v.number(),
    updatedAt: v.number(),
  })
    .index('link', ['linkId'])
    .index('person', ['personId']),
  personCloudState: defineTable({
    personId: v.id('people'),
    revision: v.number(),
    sealed: v.string(),
    updatedAt: v.number(),
  }).index('person', ['personId']),
  personCloudOperations: defineTable({
    personId: v.id('people'),
    operationId: v.string(),
    inputHash: v.string(),
    revision: v.number(),
    createdAt: v.number(),
  })
    .index('operation', ['personId', 'operationId'])
    .index('person', ['personId', 'createdAt']),
};
