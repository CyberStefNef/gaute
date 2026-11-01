import { v } from 'convex/values';
import { components, internalMutation } from './functions';

// Deliberately isolated test controls. Never copy these into convex/.
export const session = internalMutation({
  args: { userId: v.string(), expiresAt: v.number(), updatedAt: v.number() },
  handler: (ctx, { userId, expiresAt, updatedAt }) =>
    ctx.runMutation(components.betterAuth.adapter.updateOne, {
      input: {
        model: 'session',
        where: [{ field: 'userId', value: userId }],
        update: { expiresAt, updatedAt },
      },
    }),
});

export const expireTransfer = internalMutation({
  args: { id: v.id('transfers') },
  handler: (ctx, { id }) => ctx.db.patch('transfers', id, { expiresAt: Date.now() - 1 }),
});
