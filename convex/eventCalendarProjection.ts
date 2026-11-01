import type { QueryCtx } from './_generated/server';
import type { Doc } from './_generated/dataModel';
import { canReadEvent } from './eventPolicy';
import type { CalendarProjection } from '../server/calendar/model';

// Producer, reconnect backfill and the final delivery check share this exact
// projection. Unrelated RSVP/audience revisions cannot change its content.
export async function eventCalendarProjection(
  ctx: Pick<QueryCtx, 'db'>,
  event: Doc<'privateEvents'>,
  member: Doc<'eventMembers'>,
): Promise<CalendarProjection | null> {
  if (
    event.state !== 'confirmed' ||
    event.endsAt <= Date.now() ||
    ['left', 'removed'].includes(member.state) ||
    (member.personId !== event.ownerId && member.response !== 'in') ||
    !(await canReadEvent(ctx, event, member.personId))
  )
    return null;
  const reconfirm =
    member.personId !== event.ownerId && member.respondedSchedule !== event.scheduleRevision;
  return {
    title: `${reconfirm ? 'Needs reconfirmation · ' : ''}${event.title}${event.when.kind === 'date' ? ' · Time to be decided' : ''}`,
    when: event.when,
    url: `https://gaute.beer/event/${event._id}`,
    ...(event.place ? { location: event.place } : {}),
  };
}
