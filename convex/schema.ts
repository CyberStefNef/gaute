import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';

// Payloads are validated by the shared Valibot domain schemas before insertion.
// Separate records bound document sizes and keep private fields server-side.
const record = () =>
  defineTable({ groupId: v.id('groups'), key: v.string(), value: v.any() })
    .index('groupId', ['groupId'])
    .index('groupKey', ['groupId', 'key']);
export default defineSchema({
  groups: defineTable({
    key: v.string(),
    revision: v.number(),
    adminHash: v.string(),
    metadata: v.any(),
    createdAt: v.string(),
    updatedAt: v.string(),
  }).index('key', ['key']),
  members: record(),
  items: record(),
  rounds: record(),
  routes: record(),
  notifications: record(),
  operations: defineTable({ groupId: v.id('groups'), key: v.string(), memberId: v.string() })
    .index('groupKey', ['groupId', 'key'])
    .index('member', ['groupId', 'memberId']),
  venues: defineTable({ key: v.string(), name: v.string() }).index('key', ['key']),
  pushSubscriptions: defineTable({
    groupId: v.id('groups'),
    memberId: v.string(),
    token: v.string(),
    language: v.string(),
    updatedAt: v.number(),
  })
    .index('groupId', ['groupId'])
    .index('member', ['groupId', 'memberId']),
  pushDeliveries: defineTable({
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
  }).index('groupId', ['groupId']),
});
