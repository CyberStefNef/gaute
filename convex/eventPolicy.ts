import type { QueryCtx } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';

export async function eventMembership(
  ctx: Pick<QueryCtx, 'db'>,
  eventId: Id<'privateEvents'>,
  personId: Id<'people'>,
) {
  return ctx.db
    .query('eventMembers')
    .withIndex('eventPerson', (q) => q.eq('eventId', eventId).eq('personId', personId))
    .unique();
}
export async function canReadEvent(
  ctx: Pick<QueryCtx, 'db'>,
  event: Doc<'privateEvents'>,
  personId: Id<'people'>,
) {
  const person = await ctx.db.get(personId),
    owner = await ctx.db.get(event.ownerId);
  if (
    !person ||
    person.deletedAt !== undefined ||
    person.mergingAt !== undefined ||
    !owner ||
    owner.mergingAt !== undefined ||
    (owner.deletedAt !== undefined && event.state !== 'cancelled')
  )
    return false;
  const member = await eventMembership(ctx, event._id, personId);
  return Boolean(member && !['left', 'removed'].includes(member.state));
}
