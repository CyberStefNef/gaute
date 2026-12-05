import { ConvexError } from 'convex/values';
import type { MutationCtx, QueryCtx } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import { SharedQueue } from './model';
import { SocialModel } from './socialModel';
import { blocked, friendship } from './socialPolicy';
import { assertPersonMayShare, sharingEnabled } from './sharingPolicy';
import { sealPrivate, openPrivate } from './privateEnvelope';
import { insertSocialInbox } from './socialNotificationModel';
import { venueById } from './venueIdentity';
import { isCanonicalCityId } from '../src/lib/cities';

const DAY = 86_400_000;
/** Owner decisions of 22 November 2026 for public open evenings. */
export const OPEN_EVENING_LIMITS = {
  publicMembers: 12,
  pendingPerEvening: 20,
  outstandingPerRequester: 5,
  hostAccountAge: 7 * DAY,
} as const;
export type Visibility = 'closed' | 'friends' | 'public';

const binding = (row: { groupId: Id<'groups'>; eveningRevision: number }) =>
  `open-evening:${row.groupId}:${row.eveningRevision}`;

function activePerson(person: Doc<'people'> | null): person is Doc<'people'> {
  return Boolean(
    person &&
    person.deletedAt === undefined &&
    person.mergingAt === undefined &&
    !person.mergedInto &&
    person.suspendedAt === undefined,
  );
}

/** A minimum account age or a linked account makes throwaway hosts harder. */
export async function mayHostPublicly(ctx: Pick<QueryCtx, 'db'>, person: Doc<'people'>) {
  if (Date.now() - person.createdAt >= OPEN_EVENING_LIMITS.hostAccountAge) return true;
  return Boolean(
    await ctx.db
      .query('personAuthLinks')
      .withIndex('person', (q) => q.eq('personId', person._id))
      .first(),
  );
}

/**
 * The evening is still tonight's and still open, and its host is visible and
 * still the group's admin tonight. A host who left or handed over loses it.
 */
async function liveEvening(ctx: QueryCtx | MutationCtx, row: Doc<'openEvenings'>) {
  const now = Date.now();
  if (!sharingEnabled() || row.expiresAt <= now) return null;
  const host = await ctx.db.get(row.hostId);
  if (!activePerson(host)) return null;
  // Ghost mode hides the host's own participation, including an open evening.
  if ((await new SocialModel(ctx, host).ghostStatus()).mode !== 'off') return null;
  const overview = await new SharedQueue(ctx).eveningOverview(row.groupId, now);
  if (!overview?.live || overview.eveningRevision !== row.eveningRevision) return null;
  if (!overview.adminMemberId) return null;
  const admin = await ctx.db
    .query('personGroupLinks')
    .withIndex('groupMember', (q) =>
      q.eq('groupId', row.groupId).eq('memberId', overview.adminMemberId!),
    )
    .unique();
  if (admin?.personId !== row.hostId) return null;
  return { host, overview };
}

/** People linked to the group's memberships, including the host. */
async function groupPeople(ctx: Pick<QueryCtx, 'db'>, groupId: Id<'groups'>) {
  const links = await ctx.db
    .query('personGroupLinks')
    .withIndex('group', (q) => q.eq('groupId', groupId))
    .take(60);
  return new Set(links.map((link) => link.personId));
}
async function memberOf(ctx: Pick<QueryCtx, 'db'>, groupId: Id<'groups'>, person: Id<'people'>) {
  return (await groupPeople(ctx, groupId)).has(person);
}
/** A stranger never meets someone in the group who blocked them, or whom they blocked. */
async function blockedByGroup(
  ctx: Pick<QueryCtx, 'db'>,
  groupId: Id<'groups'>,
  person: Id<'people'>,
) {
  for (const other of await groupPeople(ctx, groupId))
    if (other !== person && (await blocked(ctx, person, other))) return true;
  return false;
}
/** Members tonight plus approved requesters who have not joined yet. */
async function committedMembers(
  ctx: Pick<QueryCtx, 'db'>,
  row: Doc<'openEvenings'>,
  members: number,
) {
  const people = await groupPeople(ctx, row.groupId);
  const approved = await ctx.db
    .query('joinRequests')
    .withIndex('evening', (q) => q.eq('openEveningId', row._id).eq('state', 'approved'))
    .take(OPEN_EVENING_LIMITS.pendingPerEvening + OPEN_EVENING_LIMITS.publicMembers);
  return members + approved.filter((request) => !people.has(request.requesterId)).length;
}

/**
 * Checked before any new membership: the admin's block keeps a person out of
 * the group, and an evening open to anyone nearby stays within its cap even
 * when someone forwards the group link.
 */
export async function assertJoinAdmission(
  ctx: Pick<QueryCtx, 'db'>,
  token: string,
  person: Doc<'people'>,
) {
  const admission = await new SharedQueue(ctx as QueryCtx).joinAdmission(token);
  if (
    admission.adminPersonId &&
    admission.adminPersonId !== person._id &&
    (await blocked(ctx, person._id, admission.adminPersonId))
  )
    throw new ConvexError('This evening is unavailable.');
  const row = await ctx.db
    .query('openEvenings')
    .withIndex('group', (q) => q.eq('groupId', admission.groupId))
    .unique();
  if (row?.visibility === 'public' && admission.members >= OPEN_EVENING_LIMITS.publicMembers)
    throw new ConvexError('This evening is full.');
}

/**
 * The host's Block in Group: besides the group's own block and removal, the
 * two people block each other in Gaute, so the guest cannot rejoin through the
 * link or ask to join the host's later evenings.
 */
export async function blockGuest(
  ctx: MutationCtx,
  person: Doc<'people'>,
  input: { token: string; memberToken: string; memberId: string },
) {
  const queue = new SharedQueue(ctx);
  const admin = await queue.eveningAdmin(input.token, input.memberToken);
  if (!admin.admin) throw new ConvexError('Only the group admin can block a guest.');
  if ((await queue.linkedPerson(input.token, input.memberToken)) !== person._id)
    throw new ConvexError('Membership ownership required.');
  const guest = await ctx.db
    .query('personGroupLinks')
    .withIndex('groupMember', (q) => q.eq('groupId', admin.groupId).eq('memberId', input.memberId))
    .unique();
  // An unlinked membership has no Gaute identity to block; the group block holds.
  if (!guest || guest.personId === person._id) return { blocked: false };
  await new SocialModel(ctx, person).setBlock(guest.personId, true);
  return { blocked: true };
}

export async function eveningVisibility(
  ctx: QueryCtx | MutationCtx,
  person: Doc<'people'>,
  token: string,
  memberToken: string,
) {
  const admin = await new SharedQueue(ctx).eveningAdmin(token, memberToken);
  const row = await ctx.db
    .query('openEvenings')
    .withIndex('group', (q) => q.eq('groupId', admin.groupId))
    .unique();
  const current =
    row && row.hostId === person._id && row.eveningRevision === admin.eveningRevision ? row : null;
  return {
    admin: admin.admin,
    visibility: (current?.visibility ?? 'closed') as Visibility,
    mayHostPublicly: await mayHostPublicly(ctx, person),
  };
}

export async function setEveningVisibility(
  ctx: MutationCtx,
  person: Doc<'people'>,
  input: { token: string; memberToken: string; visibility: Visibility; city: string },
) {
  const queue = new SharedQueue(ctx);
  const admin = await queue.eveningAdmin(input.token, input.memberToken);
  if (!admin.admin) throw new ConvexError('Only the group admin can choose who can join.');
  if ((await queue.linkedPerson(input.token, input.memberToken)) !== person._id)
    throw new ConvexError('Membership ownership required.');
  const existing = await ctx.db
    .query('openEvenings')
    .withIndex('group', (q) => q.eq('groupId', admin.groupId))
    .unique();
  if (input.visibility === 'closed') {
    if (existing) await closeOpenEvening(ctx, existing);
    return;
  }
  assertPersonMayShare(person);
  if (!person.displayName.trim()) throw new ConvexError('Choose a display name first.');
  if ((await new SocialModel(ctx, person).ghostStatus()).mode !== 'off')
    throw new ConvexError('Turn off Ghost mode to open your evening.');
  if (!isCanonicalCityId(input.city)) throw new ConvexError('Choose a city.');
  if (input.visibility === 'public' && !(await mayHostPublicly(ctx, person)))
    throw new ConvexError(
      'Hosting for anyone nearby needs an account that is a week old or a linked sign-in.',
    );
  const overview = await queue.eveningOverview(admin.groupId);
  if (!overview?.live) throw new ConvexError('Tonight has ended.');
  const row = {
    groupId: admin.groupId,
    hostId: person._id,
    visibility: input.visibility,
    city: input.city,
    eveningRevision: overview.eveningRevision,
    sealed: await sealPrivate(
      { token: input.token },
      binding({ groupId: admin.groupId, eveningRevision: overview.eveningRevision }),
    ),
    expiresAt: overview.expiresAt,
    // A new round of the evening is opened anew.
    createdAt:
      existing?.eveningRevision === overview.eveningRevision ? existing.createdAt : Date.now(),
  };
  if (existing && existing.eveningRevision === row.eveningRevision) {
    // Narrowing to friends ends strangers' pending requests; approvals remain.
    if (row.visibility === 'friends') await settlePending(ctx, existing, 'declined');
    await ctx.db.patch(existing._id, row);
  } else {
    if (existing) await closeOpenEvening(ctx, existing);
    await ctx.db.insert('openEvenings', row);
  }
}

async function settlePending(ctx: MutationCtx, row: Doc<'openEvenings'>, state: 'declined') {
  for (const request of await ctx.db
    .query('joinRequests')
    .withIndex('evening', (q) => q.eq('openEveningId', row._id).eq('state', 'pending'))
    .take(50))
    await ctx.db.patch(request._id, { state, decidedAt: Date.now() });
}

export async function closeOpenEvening(ctx: MutationCtx, row: Doc<'openEvenings'>) {
  for (const request of await ctx.db
    .query('joinRequests')
    .withIndex('pair', (q) => q.eq('openEveningId', row._id))
    .take(200))
    await ctx.db.delete(request._id);
  await ctx.db.delete(row._id);
}

async function projection(
  ctx: Pick<QueryCtx, 'db'>,
  row: Doc<'openEvenings'>,
  overview: NonNullable<Awaited<ReturnType<SharedQueue['eveningOverview']>>>,
) {
  const next = overview.stops.find((stop) => !stop.done) ?? null;
  // A stop's name is text a member typed; the city sees only the catalogue's.
  const venue = next ? await venueById(ctx, next.venueId).catch(() => null) : null;
  return {
    id: row._id,
    visibility: row.visibility,
    city: row.city,
    going: overview.members,
    nextStop: venue ? { venueId: venue.key, venueName: venue.name } : null,
    // Coarse: the half hour the host opened the evening, never a live position.
    openedAt: Math.floor(row.createdAt / 1_800_000) * 1_800_000,
  };
}

/** Friends' open evenings: friends see the planned stops and can join directly. */
export async function friendsOpenEvenings(ctx: QueryCtx, viewer: Doc<'people'>) {
  if (!sharingEnabled()) return [];
  const result = [];
  for (const friend of await new SocialModel(ctx, viewer).friends()) {
    if (friend.muted) continue;
    for (const row of await ctx.db
      .query('openEvenings')
      .withIndex('host', (q) => q.eq('hostId', friend.id))
      .take(5)) {
      const live = await liveEvening(ctx, row);
      if (!live) continue;
      result.push({
        ...(await projection(ctx, row, live.overview)),
        hostId: friend.id,
        hostName: friend.displayName,
        stops: live.overview.stops,
        joined: await memberOf(ctx, row.groupId, viewer._id),
      });
    }
  }
  return result;
}

/**
 * Anyone nearby sees only the area, the next stop, a coarse time and how many
 * are going. Names and every stop appear only after the host approves.
 */
export async function publicOpenEvenings(ctx: QueryCtx, viewer: Doc<'people'>, city: string) {
  if (!sharingEnabled() || !isCanonicalCityId(city)) return [];
  const rows = await ctx.db
    .query('openEvenings')
    .withIndex('city', (q) =>
      q.eq('visibility', 'public').eq('city', city).gt('expiresAt', Date.now()),
    )
    .take(50);
  const result = [];
  for (const row of rows) {
    if (row.hostId === viewer._id || (await blocked(ctx, viewer._id, row.hostId))) continue;
    const live = await liveEvening(ctx, row);
    if (!live || (await memberOf(ctx, row.groupId, viewer._id))) continue;
    const request = await ctx.db
      .query('joinRequests')
      .withIndex('pair', (q) => q.eq('openEveningId', row._id).eq('requesterId', viewer._id))
      .unique();
    result.push({
      ...(await projection(ctx, row, live.overview)),
      full: live.overview.members >= OPEN_EVENING_LIMITS.publicMembers,
      request: request ? { id: request._id, state: request.state } : null,
    });
  }
  return result.sort((a, b) => b.openedAt - a.openedAt);
}

async function admitted(ctx: MutationCtx, viewer: Doc<'people'>, row: Doc<'openEvenings'>) {
  const relation = await friendship(ctx, viewer._id, row.hostId);
  if (relation?.state === 'accepted') return true;
  if (row.visibility !== 'public') return false;
  const request = await ctx.db
    .query('joinRequests')
    .withIndex('pair', (q) => q.eq('openEveningId', row._id).eq('requesterId', viewer._id))
    .unique();
  if (request?.state !== 'approved') return false;
  // An approval admits one membership. A claim whose join did not complete
  // (pending edits elsewhere, a lost response) may be retried until it does.
  if (request.claimedAt !== undefined && (await memberOf(ctx, row.groupId, viewer._id)))
    return false;
  if (request.claimedAt === undefined) await ctx.db.patch(request._id, { claimedAt: Date.now() });
  return true;
}

/** Releases the group capability to a friend, or to an approved requester. */
export async function joinOpenEvening(
  ctx: MutationCtx,
  viewer: Doc<'people'>,
  id: Id<'openEvenings'>,
) {
  assertPersonMayShare(viewer);
  const row = await ctx.db.get(id);
  if (!row || row.hostId === viewer._id || (await blockedByGroup(ctx, row.groupId, viewer._id)))
    throw new ConvexError('This evening is unavailable.');
  const live = await liveEvening(ctx, row);
  if (!live || !(await admitted(ctx, viewer, row)))
    throw new ConvexError('This evening is unavailable.');
  // The cap is enforced again when the membership is created.
  if (row.visibility === 'public' && live.overview.members >= OPEN_EVENING_LIMITS.publicMembers)
    throw new ConvexError('This evening is full.');
  return openPrivate<{ token: string }>(row.sealed, binding(row));
}

/** What a stranger saw of an evening, for a report's evidence. */
export async function reportEvidence(ctx: QueryCtx | MutationCtx, row: Doc<'openEvenings'>) {
  const live = await liveEvening(ctx, row);
  const seen = live ? await projection(ctx, row, live.overview) : null;
  return { city: row.city, nextStop: seen?.nextStop?.venueName ?? '' };
}

export async function requestToJoin(
  ctx: MutationCtx,
  viewer: Doc<'people'>,
  id: Id<'openEvenings'>,
) {
  assertPersonMayShare(viewer);
  if (!viewer.displayName.trim()) throw new ConvexError('Choose a display name first.');
  const row = await ctx.db.get(id);
  if (
    !row ||
    row.visibility !== 'public' ||
    row.hostId === viewer._id ||
    (await blockedByGroup(ctx, row.groupId, viewer._id))
  )
    throw new ConvexError('This evening is unavailable.');
  const live = await liveEvening(ctx, row);
  if (!live) throw new ConvexError('This evening is unavailable.');
  const existing = await ctx.db
    .query('joinRequests')
    .withIndex('pair', (q) => q.eq('openEveningId', id).eq('requesterId', viewer._id))
    .unique();
  if (existing) {
    if (existing.state === 'declined') throw new ConvexError('Request not accepted.');
    return existing._id;
  }
  if (
    (await committedMembers(ctx, row, live.overview.members)) >= OPEN_EVENING_LIMITS.publicMembers
  )
    throw new ConvexError('This evening is full.');
  const pending = await ctx.db
    .query('joinRequests')
    .withIndex('evening', (q) => q.eq('openEveningId', id).eq('state', 'pending'))
    .take(OPEN_EVENING_LIMITS.pendingPerEvening);
  if (pending.length >= OPEN_EVENING_LIMITS.pendingPerEvening)
    throw new ConvexError('This evening has too many requests right now.');
  // Requests to evenings that have since closed no longer count.
  let outstanding = 0;
  for (const request of await ctx.db
    .query('joinRequests')
    .withIndex('requester', (q) => q.eq('requesterId', viewer._id).eq('state', 'pending'))
    .take(50))
    if (request.expiresAt > Date.now() && (await ctx.db.get(request.openEveningId))) outstanding++;
  if (outstanding >= OPEN_EVENING_LIMITS.outstandingPerRequester)
    throw new ConvexError('Wait for an answer before asking to join more evenings.');
  const now = Date.now();
  const requestId = await ctx.db.insert('joinRequests', {
    openEveningId: id,
    groupId: row.groupId,
    hostId: row.hostId,
    requesterId: viewer._id,
    state: 'pending',
    createdAt: now,
    expiresAt: row.expiresAt,
  });
  await insertSocialInbox(ctx, {
    recipientId: row.hostId,
    actorId: viewer._id,
    kind: 'join-request',
    sourceKey: `join-request:${requestId}`,
    joinRequestId: requestId,
    createdAt: now,
  });
  return requestId;
}

export async function decideJoinRequest(
  ctx: MutationCtx,
  host: Doc<'people'>,
  requestId: Id<'joinRequests'>,
  approve: boolean,
) {
  const request = await ctx.db.get(requestId);
  if (!request || request.hostId !== host._id || request.state !== 'pending')
    throw new ConvexError('This request is unavailable.');
  const row = await ctx.db.get(request.openEveningId);
  const live = row && (await liveEvening(ctx, row));
  if (!row || !live) throw new ConvexError('This evening is unavailable.');
  if (
    approve &&
    (await committedMembers(ctx, row, live.overview.members)) >= OPEN_EVENING_LIMITS.publicMembers
  )
    throw new ConvexError('This evening is full.');
  const now = Date.now();
  await ctx.db.patch(requestId, { state: approve ? 'approved' : 'declined', decidedAt: now });
  await insertSocialInbox(ctx, {
    recipientId: request.requesterId,
    actorId: host._id,
    kind: approve ? 'join-approved' : 'join-declined',
    sourceKey: `join-answer:${requestId}`,
    joinRequestId: requestId,
    createdAt: now,
  });
}

/** Morning cleanup: open evenings and requests never outlive their night. */
export async function expireOpenEvenings(ctx: MutationCtx, now = Date.now()) {
  for (const row of await ctx.db
    .query('openEvenings')
    .withIndex('expiry', (q) => q.lte('expiresAt', now))
    .take(50))
    await closeOpenEvening(ctx, row);
  for (const request of await ctx.db
    .query('joinRequests')
    .withIndex('expiry', (q) => q.lte('expiresAt', now))
    .take(100))
    await ctx.db.delete(request._id);
}
