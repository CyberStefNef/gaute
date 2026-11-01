import type { MutationCtx } from './_generated/server';
import type { Doc } from './_generated/dataModel';

// A person can have one live venue/destination across friends and legacy groups.
// Historical replay never moves this cursor backwards. Group projections carry
// the revision, so replacement hides older group fields without a 100-group fanout.
export async function advanceLiveStatus(
  ctx: MutationCtx,
  person: Doc<'people'>,
  occurredAt: number,
) {
  if (occurredAt < (person.liveStatusAt ?? 0)) return null;
  const presence = await ctx.db
    .query('socialPresence')
    .withIndex('owner', (q) => q.eq('ownerId', person._id))
    .unique();
  let visitRevision = person.visitRevision ?? 0;
  if (presence) {
    await ctx.db.patch(presence.visitId, { endedAt: occurredAt });
    await ctx.db.delete(presence._id);
    visitRevision++;
  }
  const changes = {
    liveStatusAt: occurredAt,
    liveStatusRevision: (person.liveStatusRevision ?? 0) + 1,
    visitRevision,
  };
  await ctx.db.patch(person._id, changes);
  return { ...person, ...changes };
}
