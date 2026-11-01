import { ConvexError, v, type ObjectType, type PropertyValidators } from 'convex/values';
import { mutation } from './_generated/server';
import type { MutationCtx } from './_generated/server';
import { currentPerson } from './people';

// Bind a client operation to the profile that created it, in the same transaction
// as its effects. The optional envelope preserves older API callers; current
// clients attach it to every ordinary owner mutation. It never grants access.
export function ownerMutation<Args extends PropertyValidators, Result>(definition: {
  args: Args;
  handler: (ctx: MutationCtx, args: ObjectType<Args>) => Result;
}) {
  return mutation({
    args: { ...definition.args, _expectedPersonId: v.optional(v.id('people')) },
    handler: async (ctx, input) => {
      const { _expectedPersonId, ...args } = input;
      if (_expectedPersonId !== undefined && (await currentPerson(ctx))._id !== _expectedPersonId)
        throw new ConvexError('Identity changed. Reconnect explicitly.');
      return definition.handler(ctx, args as ObjectType<Args>);
    },
  });
}
