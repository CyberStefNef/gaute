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
  if (row.groupInvite) {
    const invite = row.groupInvite;
    const relation = await friendship(ctx, recipient, row.actorId);
    if (
      invite.expiresAt <= Date.now() ||
      invite.privacyRevision !== actor.privacyRevision ||
      relation?.state !== 'accepted' ||
      invite.shareRevision <= (actor.publicCutoff ?? 0) ||
      invite.shareRevision <=
        (relation.left === actor._id ? relation.leftCutoff : relation.rightCutoff)
    )
      return false;
    const group = await ctx.db.get(invite.groupId);
    if (
      !group ||
      group.metadata.deletion ||
      group.metadata.eveningClosedAt ||
      (group.metadata.eveningRevision ?? 1) !== invite.eveningRevision
    )
      return false;
    const member = await ctx.db
      .query('members')
      .withIndex('groupKey', (q) => q.eq('groupId', invite.groupId).eq('key', invite.memberId))
      .unique();
    const link = await ctx.db
      .query('personGroupLinks')
      .withIndex('groupMember', (q) =>
        q.eq('groupId', invite.groupId).eq('memberId', invite.memberId),
      )
      .unique();
    const links = await ctx.db
      .query('personGroupLinks')
      .withIndex('group', (q) => q.eq('groupId', invite.groupId))
      .take(51);
    if (links.some((link) => link.personId === recipient)) return false;
    return Boolean(
      member &&
      !member.value.suspended &&
      !member.value.leftTonight &&
      link?.personId === actor._id,
    );
  }
  if (row.kind === 'group-invite') return false;
  if (row.kind === 'join-request' || row.kind === 'join-approved' || row.kind === 'join-declined') {
    // Strangers reach each other only through a current request on an evening
    // the host still keeps open tonight.
    const request = row.joinRequestId ? await ctx.db.get(row.joinRequestId) : null;
    if (!request || request.expiresAt <= Date.now() || !(await ctx.db.get(request.openEveningId)))
      return false;
    if (row.kind === 'join-request')
      return (
        request.hostId === recipient &&
        request.requesterId === row.actorId &&
        request.state === 'pending'
      );
    return (
      request.requesterId === recipient &&
      request.hostId === row.actorId &&
      request.state === (row.kind === 'join-approved' ? 'approved' : 'declined')
    );
  }
  if (row.kind === 'cheer') {
    // Shown while the cheer exists and the two are still friends.
    const night = Number(row.sourceKey.slice('cheer:'.length));
    const cheer = await ctx.db
      .query('eveningCheers')
      .withIndex('ownerNight', (q) =>
        q.eq('ownerId', recipient).eq('nightStartsAt', night).eq('cheererId', row.actorId),
      )
      .unique();
    return Boolean(cheer) && (await friendship(ctx, recipient, row.actorId))?.state === 'accepted';
  }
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
