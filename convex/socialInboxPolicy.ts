import type { QueryCtx } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import { blocked, friendship, maySeeVisit } from './socialPolicy';
import { eventMembership, canReadEvent } from './eventPolicy';
import { sharingEnabled } from './sharingPolicy';
export async function canReadSocialInbox(
  ctx: Pick<QueryCtx, 'db'>,
  recipient: Id<'people'>,
  row: Doc<'socialInbox'>,
) {
  if (
    row.recipientId !== recipient ||
    !sharingEnabled() ||
    (await blocked(ctx, recipient, row.actorId))
  )
    return false;
  const actor = await ctx.db.get(row.actorId),
    viewer = await ctx.db.get(recipient);
  if (
    !actor ||
    !viewer ||
    [actor, viewer].some(
      (p) =>
        p.deletedAt !== undefined ||
        p.mergingAt !== undefined ||
        p.mergedInto ||
        p.suspendedAt !== undefined,
    )
  )
    return false;
  if (
    await ctx.db
      .query('personMutes')
      .withIndex('pair', (q) => q.eq('ownerId', recipient).eq('otherId', row.actorId))
      .unique()
  )
    return false;
  if (row.visitId) {
    const visit = await ctx.db.get(row.visitId);
    return Boolean(visit && (await maySeeVisit(ctx, recipient, visit)));
  }
  if (row.eventId) {
    const event = await ctx.db.get(row.eventId);
    if (!event || !(await canReadEvent(ctx, event, recipient))) return false;
    if (row.kind === 'event-reminder') {
      const member = await eventMembership(ctx, event._id, recipient);
      return Boolean(
        event.state === 'confirmed' &&
        event.endsAt > Date.now() &&
        row.scheduleRevision === event.scheduleRevision &&
        member &&
        member.reminderMinutes &&
        (recipient === event.ownerId ||
          (member.response === 'in' && member.respondedSchedule === event.scheduleRevision)),
      );
    }
    if (row.kind === 'event-response') {
      const member = await eventMembership(ctx, event._id, row.actorId);
      return Boolean(
        event.ownerId === recipient &&
        member &&
        !['left', 'removed'].includes(member.state) &&
        member.response !== 'none' &&
        member.respondedSchedule === event.scheduleRevision,
      );
    }
    return true;
  }
  return (await friendship(ctx, recipient, row.actorId))?.state === 'accepted';
}
