import { defineTable } from 'convex/server';
import { v } from 'convex/values';
export const retentionTables = {
  retentionState: defineTable({
    key: v.literal('abandoned-guests'),
    cursor: v.union(v.string(), v.null()),
    scanned: v.number(),
    requested: v.number(),
    uncertain: v.number(),
    updatedAt: v.number(),
  }).index('key', ['key']),
};
