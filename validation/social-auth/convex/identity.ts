import { v } from 'convex/values';
import { authComponent } from './auth';
import { mutation, query, internalMutation } from './functions';
import { ensurePerson, findPerson, linkPersonAuth } from '../../../convex/personIdentity';
import type { QueryCtx } from '../../../convex/_generated/server';

// Exercise application identity ownership; only the synthetic memory is a
// fixture record. There is no second implementation of stable person mapping.
export const ensure = mutation({
  args: {},
  handler: async (ctx) => {
    const user = await authComponent.getAuthUser(ctx);
    const personId = await ensurePerson(ctx, user._id);
    const memory = await ctx.db
      .query('proofMemories')
      .withIndex('person', (q) => q.eq('personId', personId))
      .unique();
    if (!memory) await ctx.db.insert('proofMemories', { personId, note: 'Private phase 0 memory' });
    return personId;
  },
});

export const read = query({
  args: { personId: v.id('people') },
  handler: async (ctx, { personId }) => {
    const user = await authComponent.getAuthUser(ctx);
    if ((await findPerson(ctx as unknown as QueryCtx, user._id))?._id !== personId)
      throw new Error('Not the owner.');
    return ctx.db
      .query('proofMemories')
      .withIndex('person', (q) => q.eq('personId', personId))
      .unique();
  },
});

export const link = internalMutation({
  args: { source: v.string(), target: v.string() },
  handler: (ctx, { source, target }) => linkPersonAuth(ctx, source, target),
});
