import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';
import { calendarTables } from './calendarSchema';
import { personTables } from './personSchema';
import { socialTables } from './socialSchema';
import { eventTables } from './eventSchema';
import { retentionTables } from './retentionSchema';
import { privacyLedgerTables } from './privacyLedger';
import { socialNotificationTables } from './socialNotificationSchema';
import { communityTables } from './communitySchema';
import { identityTables } from './identitySchema';
import { gameTables } from './gameSchema';
import { venueReportTables } from './venueReportSchema';

// Payloads are validated by the shared Valibot domain schemas before insertion.
// Separate records bound document sizes and keep private fields server-side.
const record = () =>
  defineTable({ groupId: v.id('groups'), key: v.string(), value: v.any() }).index('groupKey', [
    'groupId',
    'key',
  ]);
export default defineSchema({
  ...calendarTables,
  ...personTables,
  ...socialTables,
  ...eventTables,
  ...identityTables,
  ...communityTables,
  ...socialNotificationTables,
  ...privacyLedgerTables,
  ...retentionTables,
  ...venueReportTables,
  ...gameTables,
  groupCreations: defineTable({
    key: v.string(),
    adminHash: v.string(),
    memberHash: v.string(),
    status: v.union(v.literal('pending'), v.literal('created')),
    expiresAt: v.number(),
    // The person who prepared it: only they may complete it, within a quota.
    ownerId: v.optional(v.id('people')),
  })
    .index('key', ['key'])
    .index('pending', ['status', 'expiresAt'])
    .index('ownerStatus', ['ownerId', 'status']),
  groups: defineTable({
    key: v.string(),
    revision: v.number(),
    adminHash: v.string(),
    metadata: v.any(),
    createdAt: v.string(),
    updatedAt: v.string(),
    eveningExpiresAt: v.optional(v.number()),
  }).index('key', ['key']),
  members: record(),
  items: record(),
  rounds: record(),
  routes: record(),
  notifications: record(),
  contentReports: defineTable({
    groupId: v.id('groups'),
    reporterId: v.optional(v.string()),
    reporterHash: v.string(),
    target: v.union(v.literal('member'), v.literal('route'), v.literal('item'), v.literal('group')),
    targetId: v.string(),
    reason: v.string(),
    details: v.string(),
    evidence: v.string(),
    evidenceErasedAt: v.optional(v.number()),
    status: v.union(v.literal('open'), v.literal('resolved')),
    resolution: v.optional(v.string()),
    createdAt: v.number(),
    resolvedAt: v.optional(v.number()),
  })
    .index('status', ['status', 'createdAt'])
    .index('resolved', ['status', 'resolvedAt'])
    .index('evidenceRetention', ['status', 'evidenceErasedAt', 'createdAt'])
    .index('group', ['groupId', 'createdAt'])
    .index('reporter', ['groupId', 'reporterHash', 'createdAt']),
  operations: defineTable({
    groupId: v.id('groups'),
    key: v.string(),
    memberId: v.string(),
    actionDigest: v.optional(v.string()),
    actionResult: v.optional(v.any()),
  })
    .index('groupKey', ['groupId', 'key'])
    .index('member', ['groupId', 'memberId'])
    .index('queueMember', ['groupId', 'memberId', 'actionDigest']),
  venues: defineTable({
    key: v.string(),
    name: v.string(),
    canonicalKey: v.optional(v.string()),
    latitude: v.optional(v.number()),
    longitude: v.optional(v.number()),
  }).index('key', ['key']),
  pushSubscriptions: defineTable({
    groupId: v.id('groups'),
    memberId: v.string(),
    token: v.string(),
    language: v.string(),
    updatedAt: v.number(),
  }).index('member', ['groupId', 'memberId']),
  pushDeliveries: defineTable({
    eveningRevision: v.optional(v.number()),
    participationRevision: v.optional(v.number()),
    actorParticipationRevision: v.optional(v.number()),
    groupId: v.id('groups'),
    groupKey: v.string(),
    memberId: v.string(),
    token: v.string(),
    language: v.string(),
    event: v.any(),
    attempts: v.number(),
    expiresAt: v.number(),
    ticketId: v.optional(v.string()),
    nextAttemptAt: v.number(),
    scheduledJob: v.optional(v.id('_scheduled_functions')),
    deliveryAttempt: v.optional(v.string()),
    leaseUntil: v.optional(v.number()),
  }).index('group', ['groupId']),
});
