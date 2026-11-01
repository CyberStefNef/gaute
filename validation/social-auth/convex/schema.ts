import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';
import appSchema from '../../../convex/schema';

// Disposable phase 0 proof data, separate from the application's database.
export default defineSchema({
  ...appSchema.tables,
  proofMemories: defineTable({ personId: v.id('people'), note: v.string() }).index('person', [
    'personId',
  ]),
  transfers: defineTable({
    sourceUserId: v.string(),
    sourceSessionId: v.string(),
    personId: v.id('people'),
    capabilityHash: v.string(),
    expiresAt: v.number(),
    state: v.union(
      v.literal('offered'),
      v.literal('claimed'),
      v.literal('completed'),
      v.literal('cancelled'),
    ),
    targetUserId: v.optional(v.string()),
    targetSessionId: v.optional(v.string()),
  }),
});
