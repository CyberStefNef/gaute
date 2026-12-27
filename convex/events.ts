import { ownerMutation as mutation } from './ownerMutation';
import { insertSocialInbox } from './socialNotificationModel';
import { makeFunctionReference } from 'convex/server';
import { v } from 'convex/values';
import { query, internalMutation } from './_generated/server';
import { sharingEnabled } from './sharingPolicy';
import { currentPerson } from './people';
import { EventModel } from './eventModel';
import { canReadEvent, eventMembership } from './eventPolicy';
import { eventWhen, eventResponse } from './eventSchema';
import { blocked } from './socialPolicy';

const fields = {
  title: v.string(),
  note: v.string(),
  when: eventWhen,
  venueId: v.optional(v.string()),
  place: v.optional(v.string()),
};
export const create = mutation({
  args: {
    operationId: v.string(),
    ...fields,
    invitees: v.array(v.id('people')),
    ghostExceptionConfirmed: v.boolean(),
  },
  handler: async (ctx, args) =>
    new EventModel(ctx, await currentPerson(ctx)).create(
      args.operationId,
      args,
      args.invitees,
      args.ghostExceptionConfirmed,
    ),
});
const groupProof = { token: v.string(), memberToken: v.string() };
export const groupAudience = query({
  args: groupProof,
  handler: async (ctx, proof) => {
    const result = await new EventModel(ctx, await currentPerson(ctx)).groupAudience(proof);
    return { members: result.members };
  },
});
export const createForGroup = mutation({
  args: {
    ...fields,
    ...groupProof,
    operationId: v.string(),
    expectedAudience: v.array(v.string()),
    ghostExceptionConfirmed: v.boolean(),
  },
  handler: async (ctx, args) =>
    new EventModel(ctx, await currentPerson(ctx)).createForGroup(
      args.operationId,
      args,
      args,
      args.expectedAudience,
      args.ghostExceptionConfirmed,
    ),
});
export const groupInvitations = query({
  args: groupProof,
  handler: async (ctx, proof) =>
    new EventModel(ctx, await currentPerson(ctx)).groupInvitations(proof),
});
export const claimGroupInvitation = mutation({
  args: { ...groupProof, id: v.id('eventGroupInvites'), confirm: v.literal(true) },
  handler: async (ctx, args) =>
    new EventModel(ctx, await currentPerson(ctx)).claimGroupInvitation(args.id, args),
});
export const read = query({
  args: { id: v.id('privateEvents') },
  handler: async (ctx, { id }) => new EventModel(ctx, await currentPerson(ctx)).read(id),
});
export const upcoming = query({
  args: {},
  handler: async (ctx) => new EventModel(ctx, await currentPerson(ctx)).upcoming(),
});
export const linkEvening = mutation({
  args: {
    id: v.id('privateEvents'),
    token: v.string(),
    memberToken: v.string(),
    expectedRevision: v.number(),
    expectedAudience: v.array(v.string()),
  },
  handler: async (ctx, args) =>
    new EventModel(ctx, await currentPerson(ctx)).linkEvening(
      args.id,
      args,
      args.expectedRevision,
      args.expectedAudience,
    ),
});
export const respond = mutation({
  args: {
    id: v.id('privateEvents'),
    response: eventResponse,
    expectedScheduleRevision: v.number(),
    expectedAudienceRevision: v.number(),
    shareResponse: v.boolean(),
    ghostExceptionConfirmed: v.boolean(),
    reminderMinutes: v.optional(v.number()),
  },
  handler: async (ctx, args) =>
    new EventModel(ctx, await currentPerson(ctx)).respond(
      args.id,
      args.response,
      args.shareResponse,
      args.ghostExceptionConfirmed,
      args.expectedScheduleRevision,
      args.expectedAudienceRevision,
      args.reminderMinutes,
    ),
});
export const suggestPlace = mutation({
  args: {
    id: v.id('privateEvents'),
    operationId: v.string(),
    expectedSuggestionRevision: v.number(),
    expectedScheduleRevision: v.number(),
    expectedAudienceRevision: v.number(),
    place: v.optional(v.string()),
    venueId: v.optional(v.string()),
    ghostExceptionConfirmed: v.boolean(),
  },
  handler: async (ctx, args) =>
    new EventModel(ctx, await currentPerson(ctx)).suggestPlace(args.id, args),
});
export const edit = mutation({
  args: {
    id: v.id('privateEvents'),
    expectedRevision: v.number(),
    ghostExceptionConfirmed: v.boolean(),
    ...fields,
    state: v.union(v.literal('tentative'), v.literal('confirmed'), v.literal('cancelled')),
  },
  handler: async (ctx, args) =>
    new EventModel(ctx, await currentPerson(ctx)).edit(
      args.id,
      args.expectedRevision,
      args,
      args.state,
      args.ghostExceptionConfirmed,
    ),
});
export const addMembers = mutation({
  args: {
    id: v.id('privateEvents'),
    invitees: v.array(v.id('people')),
    ghostExceptionConfirmed: v.boolean(),
  },
  handler: async (ctx, args) =>
    new EventModel(ctx, await currentPerson(ctx)).addMembers(
      args.id,
      args.invitees,
      args.ghostExceptionConfirmed,
    ),
});
export const removeMember = mutation({
  args: { id: v.id('privateEvents'), personId: v.id('people') },
  handler: async (ctx, args) =>
    new EventModel(ctx, await currentPerson(ctx)).removeMember(args.id, args.personId),
});
export const cancel = mutation({
  args: { id: v.id('privateEvents'), expectedRevision: v.number() },
  handler: async (ctx, { id, expectedRevision }) =>
    new EventModel(ctx, await currentPerson(ctx)).cancel(id, expectedRevision),
});
export const leave = mutation({
  args: { id: v.id('privateEvents') },
  handler: async (ctx, { id }) => new EventModel(ctx, await currentPerson(ctx)).leave(id),
});
export const revokeGroupInvitations = mutation({
  args: { id: v.id('privateEvents') },
  handler: async (ctx, { id }) => {
    const person = await currentPerson(ctx),
      event = await ctx.db.get(id);
    if (!event || event.ownerId !== person._id)
      throw Error('Only the organizer can revoke these invitations.');
    const rows = await ctx.db
      .query('eventGroupInvites')
      .withIndex('event', (q) => q.eq('eventId', id))
      .take(50);
    for (const row of rows) await ctx.db.patch(row._id, { revokedAt: Date.now() });
  },
});
export const createInvite = mutation({
  args: { id: v.id('privateEvents'), ghostExceptionConfirmed: v.boolean() },
  handler: async (ctx, args) =>
    new EventModel(ctx, await currentPerson(ctx)).createInvite(
      args.id,
      args.ghostExceptionConfirmed,
    ),
});
export const claimInvite = mutation({
  args: { inviteId: v.id('eventInvites'), token: v.string(), confirm: v.literal(true) },
  handler: async (ctx, args) =>
    new EventModel(ctx, await currentPerson(ctx)).claimInvite(args.inviteId, args.token),
});
export const revokeInvite = mutation({
  args: { inviteId: v.id('eventInvites') },
  handler: async (ctx, args) =>
    new EventModel(ctx, await currentPerson(ctx)).revokeInvite(args.inviteId),
});
export const setReminder = mutation({
  args: { id: v.id('privateEvents'), minutes: v.number() },
  handler: async (ctx, { id, minutes }) =>
    new EventModel(ctx, await currentPerson(ctx)).setReminder(id, minutes),
});
const remindRef = makeFunctionReference<'mutation'>('events:remind');
export const remind = internalMutation({
  args: {},
  handler: async (ctx) => {
    if (process.env.GAUTE_RESTORE_MODE === '1') return;
    if (!sharingEnabled()) return;
    const now = Date.now();
    const due = await ctx.db
      .query('eventReminders')
      .withIndex('due', (q) => q.eq('state', 'pending').lte('dueAt', now))
      .take(100);
    if (due.length === 100) await ctx.scheduler.runAfter(0, remindRef, {});
    for (const job of due) {
      const event = await ctx.db.get(job.eventId),
        member = await eventMembership(ctx, job.eventId, job.personId);
      if (
        !event ||
        event.state !== 'confirmed' ||
        event.scheduleRevision !== job.scheduleRevision ||
        job.expiresAt <= now ||
        !member ||
        member.reminderMinutes === 0 ||
        !(await canReadEvent(ctx, event, job.personId)) ||
        (await blocked(ctx, event.ownerId, job.personId)) ||
        (job.personId !== event.ownerId &&
          (member.response !== 'in' || member.respondedSchedule !== event.scheduleRevision))
      ) {
        await ctx.db.patch(job._id, { state: 'cancelled' });
        continue;
      }
      const sourceKey = `reminder:${event._id}:${job.scheduleRevision}`;
      const exists = await ctx.db
        .query('socialInbox')
        .withIndex('source', (q) => q.eq('recipientId', job.personId).eq('sourceKey', sourceKey))
        .unique();
      if (!exists)
        await insertSocialInbox(ctx, {
          recipientId: job.personId,
          actorId: event.ownerId,
          kind: 'event-reminder',
          eventId: event._id,
          scheduleRevision: event.scheduleRevision,
          sourceKey,
          createdAt: now,
        });
      await ctx.db.patch(job._id, { state: 'delivered' });
    }
  },
});
