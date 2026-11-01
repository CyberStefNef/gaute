import { defineTable } from 'convex/server';
import { v } from 'convex/values';

export const eventWhen = v.union(
  v.object({ kind: v.literal('date'), date: v.string(), timeZone: v.string() }),
  v.object({ kind: v.literal('time'), start: v.number(), end: v.number(), timeZone: v.string() }),
);
export const eventResponse = v.union(
  v.literal('none'),
  v.literal('in'),
  v.literal('maybe'),
  v.literal('out'),
);
export const eventTables = {
  eventGroupInvites: defineTable({
    eventId: v.id('privateEvents'),
    groupId: v.id('groups'),
    ownerId: v.id('people'),
    memberId: v.string(),
    createdAt: v.number(),
    expiresAt: v.number(),
    revokedAt: v.optional(v.number()),
  })
    .index('member', ['groupId', 'memberId'])
    .index('event', ['eventId'])
    .index('owner', ['ownerId'])
    .index('expiry', ['expiresAt']),
  privateEvents: defineTable({
    ownerId: v.id('people'),
    operationId: v.string(),
    inputHash: v.string(),
    title: v.string(),
    note: v.string(),
    when: eventWhen,
    venueId: v.optional(v.string()),
    place: v.optional(v.string()),
    state: v.union(v.literal('tentative'), v.literal('confirmed'), v.literal('cancelled')),
    revision: v.number(),
    scheduleRevision: v.number(),
    audienceRevision: v.number(),
    endsAt: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
    groupId: v.optional(v.id('groups')),
    invitationGroupId: v.optional(v.id('groups')),
    invitationAudience: v.optional(v.array(v.string())),
  })
    .index('ownerOperation', ['ownerId', 'operationId'])
    .index('ownerCreated', ['ownerId', 'createdAt'])
    .index('ownerTime', ['ownerId', 'endsAt']),
  eventMembers: defineTable({
    eventId: v.id('privateEvents'),
    personId: v.id('people'),
    state: v.union(
      v.literal('invited'),
      v.literal('active'),
      v.literal('left'),
      v.literal('removed'),
    ),
    response: eventResponse,
    respondedSchedule: v.number(),
    audienceConsent: v.number(),
    joinedAt: v.number(),
    endsAt: v.number(),
    reminderMinutes: v.optional(v.number()),
    suggestionRevision: v.optional(v.number()),
    placeSuggestion: v.optional(
      v.object({
        place: v.string(),
        venueId: v.optional(v.string()),
        operationId: v.string(),
        inputHash: v.string(),
        scheduleRevision: v.number(),
        audienceRevision: v.number(),
        privacyRevision: v.number(),
        updatedAt: v.number(),
      }),
    ),
  })
    .index('eventPerson', ['eventId', 'personId'])
    .index('person', ['personId', 'joinedAt'])
    .index('personTime', ['personId', 'endsAt'])
    .index('event', ['eventId']),
  eventInvites: defineTable({
    eventId: v.id('privateEvents'),
    ownerId: v.id('people'),
    tokenHash: v.string(),
    expiresAt: v.number(),
    createdAt: v.number(),
    revokedAt: v.optional(v.number()),
    claimedBy: v.optional(v.id('people')),
  })
    .index('event', ['eventId', 'createdAt'])
    .index('owner', ['ownerId']),
  eventReminders: defineTable({
    eventId: v.id('privateEvents'),
    personId: v.id('people'),
    scheduleRevision: v.number(),
    dueAt: v.number(),
    expiresAt: v.number(),
    state: v.union(v.literal('pending'), v.literal('delivered'), v.literal('cancelled')),
  })
    .index('due', ['state', 'dueAt'])
    .index('member', ['eventId', 'personId'])
    .index('person', ['personId']),
  socialExceptions: defineTable({
    personId: v.id('people'),
    eventId: v.id('privateEvents'),
    kind: v.union(v.literal('invitation'), v.literal('response')),
    privacyRevision: v.number(),
    audienceRevision: v.number(),
    createdAt: v.number(),
  }).index('personEvent', ['personId', 'eventId']),
};
