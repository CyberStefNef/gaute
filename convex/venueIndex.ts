import { v } from 'convex/values';
import { internalMutation } from './_generated/server';

/** Applies a published catalogue change to the venue index in one transaction. */
export const apply = internalMutation({
  args: {
    set: v.array(
      v.object({
        key: v.string(),
        name: v.string(),
        canonicalKey: v.optional(v.string()),
        latitude: v.optional(v.number()),
        longitude: v.optional(v.number()),
      }),
    ),
    remove: v.array(v.string()),
  },
  handler: async (ctx, { set, remove }) => {
    const existing = (key: string) =>
      ctx.db
        .query('venues')
        .withIndex('key', (q) => q.eq('key', key))
        .unique();
    for (const key of remove) {
      const row = await existing(key);
      if (row) await ctx.db.delete(row._id);
    }
    for (const venue of set) {
      const row = await existing(venue.key);
      if (row) await ctx.db.replace(row._id, venue);
      else await ctx.db.insert('venues', venue);
    }
  },
});
