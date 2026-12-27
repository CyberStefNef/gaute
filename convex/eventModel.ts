import { QueueError } from './error';
import { venueById } from './venueIdentity';
import { appendPrivacyLedger } from './privacyLedger';
import { insertSocialInbox } from './socialNotificationModel';
import { sharingEnabled, assertPersonMayShare } from './sharingPolicy';
import { safeSharedText, visibleSharedText, SHARED_CONTENT_ERROR } from '../src/lib/content-safety';
import { makeFunctionReference } from 'convex/server';
import { ConvexError } from 'convex/values';
import type { MutationCtx, QueryCtx } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import { SocialModel } from './socialModel';
import { blocked, friendship } from './socialPolicy';
import { CalendarSync, calendarSyncEnabled } from './calendarSync';
import { calendarProjection, nextDate, type CalendarProjection } from '../server/calendar/model';
import { resolveSocialNight } from '../src/lib/social-night';
import { eventCalendarProjection } from './eventCalendarProjection';
import { eventMembership, canReadEvent } from './eventPolicy';
import { SharedQueue } from './model';

export type EventInput = {
  title: string;
  note: string;
  when: CalendarProjection['when'];
  venueId?: string;
  place?: string;
};
type Ctx = QueryCtx | MutationCtx;
const remindRef = makeFunctionReference<'mutation'>('events:remind');
function fail(message = 'Event unavailable.'): never {
  throw new ConvexError(message);
}
function scheduleKey(when: CalendarProjection['when']) {
  return JSON.stringify(
    when.kind === 'date'
      ? [when.kind, when.date, when.timeZone]
      : [when.kind, when.start, when.end, when.timeZone],
  );
}
async function digest(value: string) {
  return Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))),
    (b) => b.toString(16).padStart(2, '0'),
  ).join('');
}
function normalize(input: EventInput) {
  const title = input.title.normalize('NFC').trim() || 'Beer with friends',
    note = input.note.normalize('NFC').trim();
  if (
    title.length > 80 ||
    note.length > 1000 ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(title + note)
  )
    fail('Keep the title under 80 characters and the note under 1,000.');
  if (
    !safeSharedText(title) ||
    !safeSharedText(note) ||
    (input.place && !safeSharedText(input.place))
  )
    fail(SHARED_CONTENT_ERROR);
  let when: CalendarProjection['when'];
  try {
    when = calendarProjection({
      title,
      when: input.when,
      url: 'https://gaute.beer/event/validation',
    }).when;
  } catch {
    return fail('Choose a valid date, time and timezone.');
  }
  if (when.kind === 'time' && when.end - when.start > 12 * 3_600_000)
    fail('Keep the calendar duration within twelve hours.');
  const night =
    when.kind === 'time'
      ? resolveSocialNight(when.start, when.timeZone)
      : resolveSocialNight(Date.parse(nextDate(when.date) + 'T00:00:00Z'), 'UTC');
  // Resolve a date-only nightlife day in the event timezone without inventing
  // an event start time. Noon is only a civil-date anchor for the 06:00 boundary.
  let endsAt = night.expiresAt;
  if (when.kind === 'date') {
    const anchor = Date.parse(when.date + 'T12:00:00Z');
    let found: ReturnType<typeof resolveSocialNight> | undefined;
    for (let offset = -18; offset <= 18; offset += 3) {
      const candidate = resolveSocialNight(anchor + offset * 3_600_000, when.timeZone);
      if (candidate.date === when.date) {
        found = candidate;
        break;
      }
    }
    if (!found) fail('This event date requires timezone review.');
    endsAt = found.expiresAt;
  }
  if (endsAt <= Date.now() || endsAt > Date.now() + 366 * 86_400_000)
    fail('Choose an upcoming date within the next year.');
  if (input.place !== undefined && (!input.place.trim() || input.place.length > 200))
    fail('Use a meeting place of 1–200 characters.');
  return {
    title,
    note,
    when,
    endsAt,
    ...(input.venueId ? { venueId: input.venueId } : {}),
    ...(input.place ? { place: input.place.trim() } : {}),
  };
}

export class EventModel {
  private remindersScheduled = new Set<number>();
  constructor(
    private ctx: Ctx,
    private person: Doc<'people'>,
  ) {}
  private get writer() {
    return this.ctx as MutationCtx;
  }
  async refreshCalendar(id: Id<'privateEvents'>) {
    const event = await this.ctx.db.get(id),
      member = await eventMembership(this.ctx, id, this.person._id);
    if (event && member) await this.calendar(event, member);
  }
  private async load(id: Id<'privateEvents'>) {
    const event = await this.ctx.db.get(id);
    if (!event || !(await canReadEvent(this.ctx, event, this.person._id))) return fail();
    return event;
  }
  private async members(eventId: Id<'privateEvents'>) {
    const members = await this.ctx.db
      .query('eventMembers')
      .withIndex('event', (q) => q.eq('eventId', eventId))
      .take(51);
    if (members.length > 50) fail('Event membership requires reconciliation.');
    return members;
  }
  private async fields(input: EventInput) {
    const fields = normalize(input);
    if (fields.venueId) {
      const venue = await venueById(this.ctx, fields.venueId!);
      if (!venue) fail('Choose an available catalogue venue or a free-text meeting place.');
      fields.place = venue.name;
      fields.venueId = venue.key;
    }
    return fields;
  }
  private async exception(
    eventId: Id<'privateEvents'>,
    kind: 'invitation' | 'response',
    audienceRevision: number,
    confirmed: boolean,
  ) {
    if ((await new SocialModel(this.ctx, this.person).ghostStatus()).mode === 'off') return;
    if (!confirmed) fail('Ghost mode is on. Confirm this action’s audience before sending.');
    await this.writer.db.insert('socialExceptions', {
      personId: this.person._id,
      eventId,
      kind,
      audienceRevision,
      privacyRevision: this.person.privacyRevision,
      createdAt: Date.now(),
    });
  }
  private async notify(
    event: Doc<'privateEvents'>,
    personId: Id<'people'>,
    kind: 'event-invite' | 'event-update',
  ) {
    if (personId === this.person._id || (await blocked(this.ctx, event.ownerId, personId))) return;
    const muted = await this.ctx.db
      .query('personMutes')
      .withIndex('pair', (q) => q.eq('ownerId', personId).eq('otherId', event.ownerId))
      .unique();
    if (muted) return;
    const sourceKey = `${event._id}:${event.revision}:${kind}`;
    if (
      await this.ctx.db
        .query('socialInbox')
        .withIndex('source', (q) => q.eq('recipientId', personId).eq('sourceKey', sourceKey))
        .unique()
    )
      return;
    await insertSocialInbox(this.writer, {
      recipientId: personId,
      actorId: this.person._id,
      kind,
      sourceKey,
      eventId: event._id,
      eventRevision: event.revision,
      createdAt: Date.now(),
    });
  }
  private async calendar(event: Doc<'privateEvents'>, member: Doc<'eventMembers'>) {
    const connections = [];
    for (const state of ['connected', 'initializing', 'needsReconnect'] as const)
      connections.push(
        ...(await this.ctx.db
          .query('calendarConnections')
          .withIndex('ownerProviderState', (q) =>
            q.eq('ownerId', member.personId).eq('provider', 'google').eq('state', state),
          )
          .take(11)),
      );
    if (connections.length > 10) fail('Calendar connections require reconciliation.');
    const projection = calendarSyncEnabled()
      ? await eventCalendarProjection(this.ctx, event, member)
      : null;
    for (const connection of connections)
      await new CalendarSync(this.writer).setDesired({
        connectionId: connection._id,
        eventKey: event._id,
        revision: event.revision,
        projection,
      });
  }
  private async reminder(event: Doc<'privateEvents'>, member: Doc<'eventMembers'>) {
    const previous = await this.ctx.db
      .query('eventReminders')
      .withIndex('member', (q) => q.eq('eventId', event._id).eq('personId', member.personId))
      .unique();
    if (previous?.state === 'pending')
      await this.writer.db.patch(previous._id, { state: 'cancelled' });
    if (
      event.when.kind !== 'time' ||
      event.state !== 'confirmed' ||
      ['left', 'removed'].includes(member.state) ||
      member.reminderMinutes === 0 ||
      (member.personId !== event.ownerId &&
        (member.response !== 'in' || member.respondedSchedule !== event.scheduleRevision))
    )
      return;
    const dueAt = event.when.start - (member.reminderMinutes ?? 30) * 60_000;
    if (dueAt <= Date.now()) return;
    const value = {
      eventId: event._id,
      personId: member.personId,
      scheduleRevision: event.scheduleRevision,
      dueAt,
      expiresAt: event.when.start,
      state: 'pending' as const,
    };
    if (previous) await this.writer.db.replace(previous._id, value);
    else await this.writer.db.insert('eventReminders', value);
    // One delivery run covers every member due at the same time.
    if (this.remindersScheduled.has(dueAt)) return;
    this.remindersScheduled.add(dueAt);
    await this.writer.scheduler.runAt(dueAt, remindRef, {});
  }
  async create(
    operationId: string,
    input: EventInput,
    invitees: Id<'people'>[],
    ghostExceptionConfirmed: boolean,
  ) {
    if (!this.person.displayName || !/^[A-Za-z\d_-]{1,80}$/.test(operationId))
      fail('Choose a name and a valid event operation.');
    assertPersonMayShare(this.person);
    const ids = [...new Set(invitees)].sort();
    if (ids.length > 49 || ids.includes(this.person._id)) fail('Invite up to 49 other people.');
    const fields = await this.fields(input),
      inputHash = await digest(JSON.stringify({ ...fields, invitees: ids }));
    const existing = await this.ctx.db
      .query('privateEvents')
      .withIndex('ownerOperation', (q) =>
        q.eq('ownerId', this.person._id).eq('operationId', operationId),
      )
      .unique();
    if (existing) {
      if (existing.inputHash !== inputHash) fail('This operation was already used.');
      return existing._id;
    }
    for (const id of ids) {
      const friend = await friendship(this.ctx, this.person._id, id),
        person = await this.ctx.db.get(id);
      if (
        !person ||
        person.deletedAt !== undefined ||
        friend?.state !== 'accepted' ||
        (await blocked(this.ctx, this.person._id, id))
      )
        fail('An invitee is unavailable.');
    }
    const recent = await this.ctx.db
      .query('privateEvents')
      .withIndex('ownerCreated', (q) =>
        q.eq('ownerId', this.person._id).gte('createdAt', Date.now() - 86_400_000),
      )
      .order('desc')
      .take(21);
    if (recent.filter((event) => event.createdAt > Date.now() - 86_400_000).length >= 20)
      fail('Event creation limit reached. Try again tomorrow.');
    const id = await this.writer.db.insert('privateEvents', {
      ...fields,
      ownerId: this.person._id,
      operationId,
      inputHash,
      state: 'tentative',
      revision: 1,
      scheduleRevision: 1,
      audienceRevision: 1,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    await this.exception(id, 'invitation', 1, ghostExceptionConfirmed);
    const event = (await this.ctx.db.get(id))!;
    for (const personId of [this.person._id, ...ids]) {
      await this.writer.db.insert('eventMembers', {
        eventId: id,
        personId,
        state: personId === this.person._id ? 'active' : 'invited',
        response: personId === this.person._id ? 'in' : 'none',
        respondedSchedule: personId === this.person._id ? 1 : 0,
        audienceConsent: 0,
        joinedAt: Date.now(),
        endsAt: event.endsAt,
      });
      await this.notify(event, personId, 'event-invite');
    }
    return id;
  }
  async groupAudience(proof: { token: string; memberToken: string }) {
    const queue = new SharedQueue(this.ctx);
    const membership = await queue.proveMembership(proof.token, proof.memberToken);
    const link = await this.ctx.db
      .query('personGroupLinks')
      .withIndex('groupMember', (q) =>
        q.eq('groupId', membership.groupId).eq('memberId', membership.memberId),
      )
      .unique();
    if (link && link.personId !== this.person._id)
      fail('Use the identity that owns this group membership.');
    const snapshot = await queue.get(proof.token, {
      memberToken: proof.memberToken,
      viewerPerson: this.person._id,
    });
    if (snapshot.metadata.members.length > 50) fail('Invite up to 49 other people.');
    return {
      membership,
      members: snapshot.metadata.members.map((member) => ({ id: member.id, name: member.name })),
    };
  }
  async createForGroup(
    operationId: string,
    input: EventInput,
    proof: { token: string; memberToken: string },
    expectedAudience: string[],
    exception: boolean,
  ) {
    const audience = await this.groupAudience(proof);
    const ids = audience.members.map((member) => member.id).sort();
    if (JSON.stringify([...new Set(expectedAudience)].sort()) !== JSON.stringify(ids))
      fail('The evening audience changed. Review before inviting.');
    const id = await this.create(operationId, input, [], exception);
    const event = (await this.ctx.db.get(id))!;
    if (event.invitationGroupId) {
      if (
        event.invitationGroupId !== audience.membership.groupId ||
        JSON.stringify(event.invitationAudience) !== JSON.stringify(ids)
      )
        fail('This operation was already used for another audience.');
      return id;
    }
    // Explicit invitations are bound to the original membership. A shared group
    // token alone cannot claim another member's invitation or event access.
    await new SharedQueue(this.ctx).linkPerson(proof.token, proof.memberToken, this.person);
    await this.writer.db.patch(id, {
      invitationGroupId: audience.membership.groupId,
      invitationAudience: ids,
    });
    for (const memberId of ids) {
      const link = await this.ctx.db
        .query('personGroupLinks')
        .withIndex('groupMember', (q) =>
          q.eq('groupId', audience.membership.groupId).eq('memberId', memberId),
        )
        .unique();
      if (memberId === audience.membership.memberId || link?.personId === this.person._id) continue;
      if (link && (await blocked(this.ctx, this.person._id, link.personId))) continue;
      await this.writer.db.insert('eventGroupInvites', {
        eventId: id,
        groupId: audience.membership.groupId,
        memberId,
        ownerId: this.person._id,
        createdAt: Date.now(),
        expiresAt: Math.min(event.endsAt, Date.now() + 30 * 86400000),
      });
    }
    return id;
  }
  async groupInvitations(proof: { token: string; memberToken: string }) {
    if (!sharingEnabled()) return [];
    // A removed member has no invitations; the client ends that session itself.
    const audience = await this.groupAudience(proof).catch((error) => {
      if (error instanceof QueueError && error.status === 403) return null;
      throw error;
    });
    if (!audience) return [];
    const { membership } = audience;
    const rows = await this.ctx.db
      .query('eventGroupInvites')
      .withIndex('member', (q) =>
        q.eq('groupId', membership.groupId).eq('memberId', membership.memberId),
      )
      .order('desc')
      .take(100);
    const result = [];
    for (const row of rows) {
      const event = await this.ctx.db.get(row.eventId),
        owner = await this.ctx.db.get(row.ownerId);
      if (
        row.revokedAt !== undefined ||
        row.expiresAt <= Date.now() ||
        !event ||
        event.state === 'cancelled' ||
        event.endsAt <= Date.now() ||
        !owner ||
        owner.deletedAt !== undefined ||
        owner.suspendedAt !== undefined ||
        (await blocked(this.ctx, this.person._id, row.ownerId)) ||
        (await eventMembership(this.ctx, row.eventId, this.person._id))
      )
        continue;
      // No event title, time, venue or participant information before claim.
      result.push({ id: row._id });
    }
    return result;
  }
  async claimGroupInvitation(
    id: Id<'eventGroupInvites'>,
    proof: { token: string; memberToken: string },
  ) {
    const available = await this.groupInvitations(proof);
    const row = await this.ctx.db.get(id);
    const { membership } = await this.groupAudience(proof);
    if (!row || row.groupId !== membership.groupId || row.memberId !== membership.memberId) fail();
    if (await eventMembership(this.ctx, row.eventId, this.person._id)) {
      if (await canReadEvent(this.ctx, (await this.ctx.db.get(row.eventId))!, this.person._id))
        return row.eventId;
      fail();
    }
    if (!available.some((invite) => invite.id === id)) fail();
    await new SharedQueue(this.ctx).linkPerson(proof.token, proof.memberToken, this.person);
    const event = (await this.ctx.db.get(row.eventId))!;
    await this.writer.db.insert('eventMembers', {
      eventId: row.eventId,
      personId: this.person._id,
      state: 'invited',
      response: 'none',
      respondedSchedule: 0,
      audienceConsent: 0,
      joinedAt: Date.now(),
      endsAt: event.endsAt,
    });
    await this.writer.db.patch(event._id, {
      audienceRevision: event.audienceRevision + 1,
      revision: event.revision + 1,
    });
    return row.eventId;
  }
  async read(id: Id<'privateEvents'>) {
    const event = await this.load(id),
      mine = (await eventMembership(this.ctx, id, this.person._id))!;
    if (!sharingEnabled())
      return {
        restricted: true as const,
        id: event._id,
        organizer: event.ownerId === this.person._id,
        revision: event.revision,
        state: event.state,
        ownResponse: mine.response,
        responses: [],
        when: null,
      };
    const organizer = event.ownerId === this.person._id,
      owner = await this.ctx.db.get(event.ownerId);
    const responses = [];
    const audience = [];
    const placeSuggestions = [];
    for (const member of await this.members(id)) {
      if (
        ['left', 'removed'].includes(member.state) ||
        (await blocked(this.ctx, this.person._id, member.personId))
      )
        continue;
      const person = await this.ctx.db.get(member.personId);
      if (
        !person ||
        person.deletedAt !== undefined ||
        (person.suspendedAt !== undefined && person._id !== this.person._id)
      )
        continue;
      audience.push({ personId: member.personId, displayName: person.displayName });
      const suggestion = member.placeSuggestion;
      if (
        suggestion &&
        event.state !== 'cancelled' &&
        event.endsAt > Date.now() &&
        member.response === 'in' &&
        member.respondedSchedule === event.scheduleRevision &&
        suggestion.scheduleRevision === event.scheduleRevision &&
        suggestion.audienceRevision === event.audienceRevision &&
        suggestion.privacyRevision === person.privacyRevision &&
        person.mergingAt === undefined &&
        person.suspendedAt === undefined &&
        !(await blocked(this.ctx, member.personId, event.ownerId))
      ) {
        placeSuggestions.push({
          personId: member.personId,
          displayName: person.displayName,
          place: visibleSharedText(suggestion.place),
          venueId: suggestion.venueId ?? null,
          revision: member.suggestionRevision ?? 0,
        });
      }

      if (
        !organizer &&
        member.personId !== this.person._id &&
        member.audienceConsent !== event.audienceRevision
      )
        continue;
      responses.push({
        personId: member.personId,
        displayName: person.displayName,
        response: member.response,
        needsReconfirmation:
          ['in', 'maybe'].includes(member.response) &&
          member.respondedSchedule !== event.scheduleRevision,
      });
    }
    let eveningKey: string | null = null;
    if (event.groupId) {
      const links = await this.ctx.db
        .query('personGroupLinks')
        .withIndex('person', (q) => q.eq('personId', this.person._id))
        .take(101);
      for (const link of links.filter((row) => row.groupId === event.groupId)) {
        const member = await this.ctx.db
          .query('members')
          .withIndex('groupKey', (q) => q.eq('groupId', link.groupId).eq('key', link.memberId))
          .unique();
        if (member && !member.value.suspended) {
          eveningKey = (await this.ctx.db.get(link.groupId))?.key ?? null;
          break;
        }
      }
    }
    return {
      restricted: false as const,
      id: event._id,
      title: visibleSharedText(event.title),
      note: visibleSharedText(event.note, ''),
      when: event.when,
      place: event.place ?? null,
      venueId: event.venueId ?? null,
      state:
        event.endsAt <= Date.now() && event.state !== 'cancelled' ? ('past' as const) : event.state,
      endsAt: event.endsAt,
      revision: event.revision,
      scheduleRevision: event.scheduleRevision,
      audienceRevision: event.audienceRevision,
      organizer,
      organizerName:
        owner &&
        owner.deletedAt === undefined &&
        owner.suspendedAt === undefined &&
        !(await blocked(this.ctx, this.person._id, event.ownerId))
          ? owner.displayName
          : null,
      canSuggestPlace:
        mine.response === 'in' &&
        mine.respondedSchedule === event.scheduleRevision &&
        event.state !== 'cancelled' &&
        event.endsAt > Date.now() &&
        this.person.suspendedAt === undefined &&
        !(await blocked(this.ctx, this.person._id, event.ownerId)),
      ownPlaceSuggestion: mine.placeSuggestion
        ? {
            place: mine.placeSuggestion.place,
            venueId: mine.placeSuggestion.venueId ?? null,
          }
        : null,
      suggestionRevision: mine.suggestionRevision ?? 0,
      placeSuggestions,
      ownResponse: mine.response,
      needsReconfirmation:
        ['in', 'maybe'].includes(mine.response) &&
        mine.respondedSchedule !== event.scheduleRevision,
      sharingResponse: mine.audienceConsent === event.audienceRevision,
      audience,
      responses,
      reminderMinutes: mine.reminderMinutes ?? 30,
      eveningLinked: Boolean(event.groupId),
      eveningKey,
    };
  }
  async linkEvening(
    id: Id<'privateEvents'>,
    proof: { token: string; memberToken: string },
    expectedRevision: number,
    expectedAudience: string[],
  ) {
    assertPersonMayShare(this.person);
    const event = await this.load(id);
    if (event.ownerId !== this.person._id) fail('Only the organizer can link an evening.');
    if (event.state !== 'confirmed' || event.endsAt <= Date.now())
      fail('Confirm an upcoming plan before linking its evening.');
    const queue = new SharedQueue(this.ctx);
    await queue.linkPerson(proof.token, proof.memberToken, this.person);
    const membership = await queue.proveMembership(proof.token, proof.memberToken);
    if (event.groupId) {
      if (event.groupId !== membership.groupId) fail('This event already has a different evening.');
      return { linked: true };
    }
    if (event.revision !== expectedRevision) fail('The event changed. Review before linking.');
    const snapshot = await queue.get(proof.token, {
      memberToken: proof.memberToken,
      viewerPerson: this.person._id,
    });
    if (
      JSON.stringify([...expectedAudience].sort()) !==
      JSON.stringify(snapshot.metadata.members.map((member) => member.id).sort())
    )
      fail('The evening audience changed. Review before linking.');
    // This association copies no event fields or credentials to the group and
    // creates no attendance, invitations, RSVP, calendar revision or notification.
    await this.writer.db.patch(id, { groupId: membership.groupId });
    return { linked: true };
  }
  async upcoming() {
    if (!sharingEnabled()) return [];
    const memberships = await this.ctx.db
      .query('eventMembers')
      .withIndex('personTime', (q) => q.eq('personId', this.person._id).gt('endsAt', Date.now()))
      .order('asc')
      .take(100);
    const events = [];
    for (const membership of memberships) {
      if (['left', 'removed'].includes(membership.state)) continue;
      const event = await this.ctx.db.get(membership.eventId);
      if (
        !event ||
        event.endsAt <= Date.now() ||
        !(await canReadEvent(this.ctx, event, this.person._id))
      )
        continue;
      events.push({
        id: event._id,
        title: event.title,
        when: event.when,
        state: event.state,
        endsAt: event.endsAt,
        place: event.place ?? null,
        response: membership.response,
        needsReconfirmation:
          ['in', 'maybe'].includes(membership.response) &&
          membership.respondedSchedule !== event.scheduleRevision,
      });
    }
    return events.sort(
      (a, b) =>
        (a.when.kind === 'time' ? a.when.start : Date.parse(a.when.date)) -
        (b.when.kind === 'time' ? b.when.start : Date.parse(b.when.date)),
    );
  }
  async suggestPlace(
    id: Id<'privateEvents'>,
    input: {
      operationId: string;
      expectedSuggestionRevision: number;
      expectedScheduleRevision: number;
      expectedAudienceRevision: number;
      place?: string;
      venueId?: string;
      ghostExceptionConfirmed: boolean;
    },
  ) {
    const event = await this.load(id);
    const member = (await eventMembership(this.ctx, id, this.person._id))!;
    const revision = member.suggestionRevision ?? 0;
    const removing = input.place === undefined && input.venueId === undefined;
    if (removing && !member.placeSuggestion) return revision;
    if (!/^[A-Za-z\d_-]{1,80}$/.test(input.operationId)) fail('Use a valid suggestion operation.');
    const inputHash = await digest(
      JSON.stringify([
        input.place ?? null,
        input.venueId ?? null,
        input.expectedScheduleRevision,
        input.expectedAudienceRevision,
      ]),
    );
    if (member.placeSuggestion?.operationId === input.operationId) {
      if (member.placeSuggestion.inputHash !== inputHash) fail('This operation was already used.');
      return revision;
    }
    if (revision !== input.expectedSuggestionRevision)
      fail('Your suggestion changed. Review before sending.');
    if (removing) {
      await appendPrivacyLedger(this.writer, {
        kind: 'event-place-withdraw',
        ownerId: this.person._id,
        recordId: id,
      });
      await this.writer.db.patch(member._id, {
        placeSuggestion: undefined,
        suggestionRevision: revision + 1,
      });
      return revision + 1;
    }
    assertPersonMayShare(this.person);
    if (
      event.state === 'cancelled' ||
      event.endsAt <= Date.now() ||
      member.response !== 'in' ||
      member.respondedSchedule !== event.scheduleRevision ||
      (await blocked(this.ctx, this.person._id, event.ownerId))
    )
      fail('Accept the current invitation before suggesting a place.');
    if (
      event.scheduleRevision !== input.expectedScheduleRevision ||
      event.audienceRevision !== input.expectedAudienceRevision
    )
      fail('The event schedule or audience changed. Review before suggesting a place.');
    if (!input.place?.trim() && !input.venueId) fail('Choose a bar or type a meeting place.');
    const fields = await this.fields({
      title: event.title,
      note: event.note,
      when: event.when,
      ...(input.place !== undefined ? { place: input.place } : {}),
      ...(input.venueId ? { venueId: input.venueId } : {}),
    });
    await this.exception(id, 'response', event.audienceRevision, input.ghostExceptionConfirmed);
    await this.writer.db.patch(member._id, {
      suggestionRevision: revision + 1,
      placeSuggestion: {
        place: fields.place!,
        ...(fields.venueId ? { venueId: fields.venueId } : {}),
        operationId: input.operationId,
        inputHash,
        scheduleRevision: event.scheduleRevision,
        audienceRevision: event.audienceRevision,
        privacyRevision: this.person.privacyRevision,
        updatedAt: Date.now(),
      },
    });
    return revision + 1;
  }
  async setReminder(id: Id<'privateEvents'>, minutes: number) {
    if (![0, 10, 30, 60, 120].includes(minutes)) fail('Choose a supported reminder.');
    const event = await this.load(id);
    if (event.state === 'cancelled' || event.endsAt <= Date.now()) fail();
    const member = (await eventMembership(this.ctx, id, this.person._id))!;
    if (member.reminderMinutes === minutes) return;
    const next = { ...member, reminderMinutes: minutes };
    await this.writer.db.patch(member._id, { reminderMinutes: minutes });
    await this.reminder(event, next);
  }
  async respond(
    id: Id<'privateEvents'>,
    response: 'none' | 'in' | 'maybe' | 'out',
    shareResponse: boolean,
    ghostExceptionConfirmed: boolean,
    expectedScheduleRevision: number,
    expectedAudienceRevision: number,
    reminderMinutes?: number,
  ) {
    if (response !== 'none') assertPersonMayShare(this.person);
    const event = await this.load(id);
    if (event.state === 'cancelled' || event.endsAt <= Date.now())
      fail('This event no longer accepts responses.');
    if (
      event.scheduleRevision !== expectedScheduleRevision ||
      event.audienceRevision !== expectedAudienceRevision
    )
      fail('The event schedule or audience changed. Review before responding.');
    if ((await blocked(this.ctx, this.person._id, event.ownerId)) && response !== 'none')
      fail('This person is unavailable.');
    if (reminderMinutes !== undefined && ![0, 10, 30, 60, 120].includes(reminderMinutes))
      fail('Choose a supported reminder.');
    const member = (await eventMembership(this.ctx, id, this.person._id))!;
    const consent = shareResponse && response !== 'none' ? event.audienceRevision : 0;
    if (
      member.response === response &&
      member.respondedSchedule === event.scheduleRevision &&
      member.audienceConsent === consent &&
      (reminderMinutes === undefined || member.reminderMinutes === reminderMinutes)
    )
      return;
    if (response !== 'none')
      await this.exception(id, 'response', event.audienceRevision, ghostExceptionConfirmed);
    if (response === 'none' || response === 'out' || !shareResponse)
      await appendPrivacyLedger(this.writer, {
        kind: 'event-response-private',
        ownerId: this.person._id,
        recordId: id,
        remove: response === 'none' || response === 'out',
      });
    const next = {
      ...member,
      state: 'active' as const,
      response,
      respondedSchedule: event.scheduleRevision,
      audienceConsent: consent,
      ...(reminderMinutes !== undefined ? { reminderMinutes } : {}),
    };
    await this.writer.db.replace(member._id, {
      eventId: next.eventId,
      personId: next.personId,
      state: next.state,
      response,
      respondedSchedule: next.respondedSchedule,
      audienceConsent: consent,
      joinedAt: member.joinedAt,
      endsAt: event.endsAt,
      suggestionRevision:
        (member.suggestionRevision ?? 0) +
        (member.placeSuggestion &&
        (response !== 'in' ||
          member.response !== 'in' ||
          member.respondedSchedule !== event.scheduleRevision)
          ? 1
          : 0),
      ...(response === 'in' &&
      member.response === 'in' &&
      member.respondedSchedule === event.scheduleRevision &&
      member.placeSuggestion
        ? { placeSuggestion: member.placeSuggestion }
        : {}),
      ...(next.reminderMinutes !== undefined ? { reminderMinutes: next.reminderMinutes } : {}),
    });
    const updated = { ...event, revision: event.revision + 1 };
    await this.writer.db.patch(id, { revision: updated.revision, updatedAt: Date.now() });
    await this.calendar(updated, next);
    await this.reminder(updated, next);
    if (response !== 'none' && event.ownerId !== this.person._id) {
      const sourceKey = `response:${id}:${this.person._id}:${event.scheduleRevision}`;
      await insertSocialInbox(this.writer, {
        recipientId: event.ownerId,
        actorId: this.person._id,
        eventId: id,
        eventRevision: updated.revision,
        scheduleRevision: event.scheduleRevision,
        kind: 'event-response',
        sourceKey,
        createdAt: Date.now(),
      });
    }
  }
  async edit(
    id: Id<'privateEvents'>,
    expectedRevision: number,
    input: EventInput,
    state: 'tentative' | 'confirmed' | 'cancelled',
    ghostExceptionConfirmed = false,
  ) {
    if (state !== 'cancelled') assertPersonMayShare(this.person);
    const event = await this.load(id);
    if (event.ownerId !== this.person._id) fail('Only the organizer can edit this event.');
    if (state === 'cancelled')
      await appendPrivacyLedger(this.writer, {
        kind: 'event-cancel',
        ownerId: this.person._id,
        recordId: id,
      });
    if (event.revision !== expectedRevision) fail('The event changed. Refresh before editing.');
    if (event.state === 'cancelled' || event.endsAt <= Date.now())
      fail('This event is no longer editable.');
    if (state !== 'cancelled')
      await this.exception(id, 'invitation', event.audienceRevision, ghostExceptionConfirmed);
    const fields =
      state === 'cancelled'
        ? {
            title: event.title,
            note: event.note,
            when: event.when,
            endsAt: event.endsAt,
            venueId: event.venueId,
            place: event.place,
          }
        : await this.fields(input);
    const changedSchedule = scheduleKey(fields.when) !== scheduleKey(event.when);
    const updated = {
      ...event,
      ...fields,
      state,
      scheduleRevision: event.scheduleRevision + (changedSchedule ? 1 : 0),
      revision: event.revision + 1,
      updatedAt: Date.now(),
    };
    await this.writer.db.patch(id, {
      ...fields,
      state,
      scheduleRevision: updated.scheduleRevision,
      revision: updated.revision,
      updatedAt: updated.updatedAt,
    });
    for (const member of await this.members(id)) {
      await this.writer.db.patch(member._id, { endsAt: updated.endsAt });
      if (!['left', 'removed'].includes(member.state))
        await this.notify(updated, member.personId, 'event-update');
      await this.calendar(updated, member);
      await this.reminder(updated, member);
    }
  }
  async cancel(id: Id<'privateEvents'>, expectedRevision: number) {
    const event = await this.load(id);
    return this.edit(
      id,
      expectedRevision,
      {
        title: event.title,
        note: event.note,
        when: event.when,
        ...(event.venueId ? { venueId: event.venueId } : {}),
        ...(event.place ? { place: event.place } : {}),
      },
      'cancelled',
    );
  }
  async leave(id: Id<'privateEvents'>) {
    const event = await this.load(id);
    if (event.ownerId === this.person._id) fail('Cancel the event before leaving as organizer.');
    await appendPrivacyLedger(this.writer, {
      kind: 'event-leave',
      ownerId: this.person._id,
      recordId: id,
    });
    const member = (await eventMembership(this.ctx, id, this.person._id))!,
      next = { ...member, state: 'left' as const, response: 'none' as const };
    await this.writer.db.patch(member._id, {
      state: 'left',
      response: 'none',
      audienceConsent: 0,
      placeSuggestion: undefined,
      suggestionRevision: (member.suggestionRevision ?? 0) + 1,
    });
    const updated = { ...event, revision: event.revision + 1 };
    await this.writer.db.patch(id, { revision: updated.revision });
    await this.calendar(updated, next);
    await this.reminder(updated, next);
  }
  async createInvite(id: Id<'privateEvents'>, ghostExceptionConfirmed: boolean) {
    assertPersonMayShare(this.person);
    const event = await this.load(id);
    if (
      event.ownerId !== this.person._id ||
      event.state === 'cancelled' ||
      event.endsAt <= Date.now()
    )
      fail();
    await this.exception(id, 'invitation', event.audienceRevision, ghostExceptionConfirmed);
    const recent = await this.ctx.db
      .query('eventInvites')
      .withIndex('event', (q) => q.eq('eventId', id).gte('createdAt', Date.now() - 86_400_000))
      .take(21);
    if (recent.length >= 20) fail('Invite limit reached. Try again tomorrow.');
    const token = crypto.randomUUID() + crypto.randomUUID(),
      expiresAt = Math.min(event.endsAt, Date.now() + 7 * 86_400_000);
    const inviteId = await this.writer.db.insert('eventInvites', {
      eventId: id,
      ownerId: this.person._id,
      tokenHash: await digest(token),
      expiresAt,
      createdAt: Date.now(),
    });
    return { inviteId, token, expiresAt };
  }
  async claimInvite(inviteId: Id<'eventInvites'>, token: string) {
    assertPersonMayShare(this.person);
    if (!this.person.displayName || token.length > 150) fail();
    const invite = await this.ctx.db.get(inviteId),
      event = invite ? await this.ctx.db.get(invite.eventId) : null;
    if (
      !invite ||
      !event ||
      event.state === 'cancelled' ||
      invite.revokedAt !== undefined ||
      invite.expiresAt <= Date.now() ||
      invite.tokenHash !== (await digest(token)) ||
      (await blocked(this.ctx, this.person._id, event.ownerId))
    )
      fail('Invite unavailable.');
    const existing = await eventMembership(this.ctx, event._id, this.person._id);
    if (invite.claimedBy) {
      if (
        invite.claimedBy !== this.person._id ||
        !existing ||
        ['left', 'removed'].includes(existing.state)
      )
        fail('Invite unavailable.');
      return event._id;
    }
    if (existing) {
      if (existing.state === 'removed') fail();
      await this.writer.db.patch(existing._id, { state: 'active' });
    } else {
      if ((await this.members(event._id)).length >= 50) fail('This event is full.');
      await this.writer.db.insert('eventMembers', {
        eventId: event._id,
        personId: this.person._id,
        state: 'active',
        response: 'none',
        respondedSchedule: 0,
        audienceConsent: 0,
        joinedAt: Date.now(),
        endsAt: event.endsAt,
      });
      // Old responses become private to their respondent and organizer until
      // each respondent explicitly agrees to the expanded audience.
      await this.writer.db.patch(event._id, {
        audienceRevision: event.audienceRevision + 1,
        revision: event.revision + 1,
      });
    }
    await this.writer.db.patch(inviteId, { claimedBy: this.person._id });
    return event._id;
  }
  async revokeInvite(inviteId: Id<'eventInvites'>) {
    const invite = await this.ctx.db.get(inviteId);
    if (!invite || invite.ownerId !== this.person._id) fail();
    await this.writer.db.patch(inviteId, { revokedAt: Date.now() });
  }
  async addMembers(
    id: Id<'privateEvents'>,
    invitees: Id<'people'>[],
    ghostExceptionConfirmed: boolean,
  ) {
    const event = await this.load(id);
    if (
      event.ownerId !== this.person._id ||
      event.state === 'cancelled' ||
      event.endsAt <= Date.now()
    )
      fail();
    assertPersonMayShare(this.person);
    await this.exception(id, 'invitation', event.audienceRevision + 1, ghostExceptionConfirmed);
    const ids = [...new Set(invitees)];
    if (ids.length > 49 || ids.includes(this.person._id)) fail('Invite up to 49 other people.');
    const members = await this.members(id),
      added = [];
    for (const personId of ids) {
      const person = await this.ctx.db.get(personId),
        relation = await friendship(this.ctx, this.person._id, personId);
      if (
        !person ||
        person.deletedAt !== undefined ||
        relation?.state !== 'accepted' ||
        (await blocked(this.ctx, this.person._id, personId))
      )
        fail('An invitee is unavailable.');
      const existing = members.find((member) => member.personId === personId);
      if (existing && !['left', 'removed'].includes(existing.state)) continue;
      if (!existing && members.length + added.filter((member) => !member).length >= 50)
        fail('This event is full.');
      if (existing)
        await this.writer.db.patch(existing._id, {
          state: 'invited',
          response: 'none',
          respondedSchedule: 0,
          audienceConsent: 0,
        });
      else
        await this.writer.db.insert('eventMembers', {
          eventId: id,
          personId,
          state: 'invited',
          response: 'none',
          respondedSchedule: 0,
          audienceConsent: 0,
          joinedAt: Date.now(),
          endsAt: event.endsAt,
        });
      added.push(existing);
    }
    if (!added.length) return;
    const updated = {
      ...event,
      audienceRevision: event.audienceRevision + 1,
      revision: event.revision + 1,
    };
    await this.writer.db.patch(id, {
      audienceRevision: updated.audienceRevision,
      revision: updated.revision,
    });
    for (const member of await this.members(id))
      if (!['left', 'removed'].includes(member.state))
        await this.notify(
          updated,
          member.personId,
          ids.includes(member.personId) ? 'event-invite' : 'event-update',
        );
  }
  async removeMember(id: Id<'privateEvents'>, personId: Id<'people'>) {
    const event = await this.load(id);
    if (event.ownerId !== this.person._id || personId === event.ownerId)
      fail('Only the organizer can remove an invitee.');
    const member = await eventMembership(this.ctx, id, personId);
    if (!member || member.state === 'removed') return;
    const updated = { ...event, revision: event.revision + 1 },
      removed = { ...member, state: 'removed' as const, response: 'none' as const };
    await this.writer.db.patch(member._id, {
      state: 'removed',
      response: 'none',
      audienceConsent: 0,
      placeSuggestion: undefined,
      suggestionRevision: (member.suggestionRevision ?? 0) + 1,
    });
    await this.writer.db.patch(id, { revision: updated.revision });
    await this.calendar(updated, removed);
    await this.reminder(updated, removed);
  }
}
