import { ConvexError } from 'convex/values';
import type { MutationCtx, QueryCtx } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import { friendShareGate } from './socialPolicy';
import { assertPersonMayShare, sharingEnabled } from './sharingPolicy';
import { insertSocialInbox } from './socialNotificationModel';

const DAY = 86_400_000;
/** Activity shows the last week of evenings; older ones belong to history. */
export const EVENING_WINDOW = 7 * DAY;
const MAX_SUMMARIES = 30;

export type EveningStop = { venueId: string; venueName: string; at: number };
export type EveningSummary = {
  key: string;
  personId: Id<'people'>;
  displayName: string;
  own: boolean;
  live: boolean;
  /** The morning boundary; a live evening is no longer live after it. */
  liveUntil: number;
  nightStartsAt: number;
  startedAt: number;
  endedAt: number;
  stops: EveningStop[];
  bars: number;
  /** Own group evening that friends cannot see yet (shareable once it ends). */
  shareable: boolean;
  /** Own group evening that the owner shared with friends. */
  shared: boolean;
  /** Own evening: names of current friends who cheered it. */
  cheers: string[];
  /** Friend's evening: the viewer cheered it. */
  cheered: boolean;
  /** Own group evening: the other members, as the group screen names them. */
  groupWith: string[] | null;
};

/** Looks up who else was in a group evening, for the owner's eyes only. */
export type CompanionLookup = (
  linkId: Id<'personGroupLinks'>,
  nightStartsAt: number,
) => Promise<string[] | null>;

/** Ordered stops without repeated consecutive check-ins at the same venue. */
export function summarizeNight(
  visits: Pick<
    Doc<'visits'>,
    'venueId' | 'venueName' | 'occurredAt' | 'receivedAt' | 'endedAt' | 'night'
  >[],
  now: number,
) {
  const ordered = [...visits].sort((a, b) => a.occurredAt - b.occurredAt);
  const stops: EveningStop[] = [];
  for (const visit of ordered)
    if (stops.at(-1)?.venueId !== visit.venueId)
      stops.push({ venueId: visit.venueId, venueName: visit.venueName, at: visit.occurredAt });
  const last = ordered.at(-1)!;
  return {
    stops,
    bars: new Set(ordered.map((visit) => visit.venueId)).size,
    startedAt: ordered[0].occurredAt,
    // A stop finished after the morning boundary still ended that night.
    endedAt: Math.min(
      Math.max(...ordered.map((visit) => visit.endedAt ?? visit.occurredAt)),
      Math.max(last.night.expiresAt, last.occurredAt),
    ),
    // An evening stays live until its morning boundary while a live check-in is
    // open. A back-dated check-in is history: it never becomes current presence.
    live: last.night.expiresAt > now && ordered.some(openLive),
  };
}

/** Mirrors checkIn's live rule: received within five minutes of the arrival. */
const openLive = (visit: Pick<Doc<'visits'>, 'endedAt' | 'occurredAt' | 'receivedAt'>) =>
  visit.endedAt === undefined && visit.receivedAt - visit.occurredAt <= 300_000;

function byNight(visits: Doc<'visits'>[]) {
  const nights = new Map<number, Doc<'visits'>[]>();
  for (const visit of visits)
    nights.set(visit.night.startsAt, [...(nights.get(visit.night.startsAt) ?? []), visit]);
  return nights;
}

const VISIT_LIMIT = 60;
async function recentVisits(ctx: Pick<QueryCtx, 'db'>, owner: Id<'people'>, since: number) {
  const visits = await ctx.db
    .query('visits')
    .withIndex('ownerTime', (q) => q.eq('ownerId', owner).gte('occurredAt', since))
    .order('desc')
    .take(VISIT_LIMIT);
  if (visits.length < VISIT_LIMIT) return visits;
  // The limit may have cut the oldest night in half; show only whole nights.
  const oldest = visits.at(-1)!.night.startsAt;
  return visits.filter((visit) => visit.night.startsAt !== oldest);
}
async function recentShares(ctx: Pick<QueryCtx, 'db'>, owner: Id<'people'>, since: number) {
  const rows = await ctx.db
    .query('eveningShares')
    .withIndex('owner', (q) => q.eq('ownerId', owner).gte('nightStartsAt', since - DAY))
    .take(50);
  return new Map(rows.map((row) => [row.nightStartsAt, row]));
}

/**
 * Evenings with at least two bars, built only from visits the viewer may see.
 * Friends see friends-audience visits, plus a member's group-evening stops only
 * after that member explicitly shared the finished evening.
 */
export async function eveningSummaries(
  ctx: Pick<QueryCtx, 'db'>,
  viewer: Doc<'people'>,
  friends: { id: Id<'people'>; displayName: string; muted: boolean }[],
  now = Date.now(),
  companions?: CompanionLookup,
): Promise<EveningSummary[]> {
  if (!sharingEnabled()) return [];
  const since = now - EVENING_WINDOW;
  const result: EveningSummary[] = [];
  const owners = [
    { id: viewer._id, displayName: viewer.displayName ?? '', own: true },
    ...friends.filter((friend) => !friend.muted).map((friend) => ({ ...friend, own: false })),
  ];
  for (const owner of owners) {
    // One owner-level check per friend; each visit then needs no reads.
    const gate = owner.own ? null : await friendShareGate(ctx, viewer._id, owner.id, since);
    if (!owner.own && !gate) continue;
    const shares = await recentShares(ctx, owner.id, since);
    const visible: Doc<'visits'>[] = [];
    for (const visit of await recentVisits(ctx, owner.id, since)) {
      if (visit.withdrawnAt !== undefined || visit.audience === 'private') continue;
      if (owner.own) visible.push(visit);
      else if (visit.audience === 'friends') {
        if (visit.sharedAt !== undefined && gate!.visible(visit.shareRevision, visit.occurredAt))
          visible.push(visit);
      } else {
        // A share covers only the stops that existed when it was made: a later
        // group check-in that night stays with the group.
        const share = shares.get(visit.night.startsAt);
        if (
          share &&
          visit.shareRevision < share.shareRevision &&
          gate!.visible(share.shareRevision, visit.occurredAt)
        )
          visible.push(visit);
      }
    }
    for (const [nightStartsAt, visits] of byNight(visible)) {
      const night = summarizeNight(visits, now);
      if (night.bars < 2) continue;
      const hasGroup = visits.some((visit) => visit.audience === 'group');
      const shared = shares.has(nightStartsAt);
      const cheers = owner.own
        ? await ctx.db
            .query('eveningCheers')
            .withIndex('ownerNight', (q) =>
              q.eq('ownerId', viewer._id).eq('nightStartsAt', nightStartsAt),
            )
            .take(50)
        : [];
      result.push({
        key: `night:${owner.id}:${nightStartsAt}:${visits[0].night.expiresAt}`,
        personId: owner.id,
        displayName: owner.displayName,
        own: owner.own,
        nightStartsAt,
        ...night,
        liveUntil: visits[0].night.expiresAt,
        shareable: owner.own && hasGroup && !shared,
        shared: owner.own && shared,
        // Only people who are still friends; blocking and unfriending also delete.
        cheers: cheers.flatMap((row) => {
          const friend = friends.find((candidate) => candidate.id === row.cheererId);
          return friend ? [friend.displayName] : [];
        }),
        cheered: !owner.own && Boolean(await cheerRow(ctx, owner.id, nightStartsAt, viewer._id)),
        groupWith: await ownCompanions(owner.own, visits, nightStartsAt, companions),
      });
    }
  }
  return result.sort((a, b) => b.endedAt - a.endedAt).slice(0, MAX_SUMMARIES);
}

/** Never for friends' evenings: group names stay with the group's members. */
async function ownCompanions(
  own: boolean,
  visits: Doc<'visits'>[],
  nightStartsAt: number,
  companions?: CompanionLookup,
) {
  const linkId = visits.find((visit) => visit.audience === 'group')?.groupLinkId;
  if (!own || !linkId || !companions) return null;
  return companions(linkId, nightStartsAt);
}

async function ownNight(ctx: Pick<QueryCtx, 'db'>, owner: Id<'people'>, nightStartsAt: number) {
  const visits = await ctx.db
    .query('visits')
    .withIndex('ownerTime', (q) =>
      q
        .eq('ownerId', owner)
        .gte('occurredAt', nightStartsAt)
        .lt('occurredAt', nightStartsAt + DAY),
    )
    .take(100);
  // Private stops are never shared, so, as in the summary, they do not keep
  // the shared part of the evening live.
  return visits.filter(
    (visit) =>
      visit.night.startsAt === nightStartsAt &&
      visit.withdrawnAt === undefined &&
      visit.audience !== 'private',
  );
}

/** Shows friends the owner's own stops from a finished group evening. */
export async function shareEvening(
  ctx: MutationCtx,
  person: Doc<'people'>,
  nightStartsAt: number,
  ghostOff: boolean,
  now = Date.now(),
) {
  assertPersonMayShare(person);
  if (!person.displayName) throw new ConvexError('Choose a display name before sharing.');
  if (!ghostOff) throw new ConvexError('Turn off Ghost mode before sharing this evening.');
  const visits = await ownNight(ctx, person._id, nightStartsAt);
  if (!visits.some((visit) => visit.audience === 'group'))
    throw new ConvexError('This evening is unavailable.');
  if (summarizeNight(visits, now).live) throw new ConvexError('Share this evening after it ends.');
  const existing = await ctx.db
    .query('eveningShares')
    .withIndex('owner', (q) => q.eq('ownerId', person._id).eq('nightStartsAt', nightStartsAt))
    .unique();
  if (existing) return;
  const shareRevision = person.shareRevision + 1;
  await ctx.db.patch(person._id, { shareRevision });
  await ctx.db.insert('eveningShares', {
    ownerId: person._id,
    nightStartsAt,
    nightExpiresAt: visits[0].night.expiresAt,
    shareRevision,
    createdAt: now,
  });
}

export async function unshareEvening(
  ctx: MutationCtx,
  person: Doc<'people'>,
  nightStartsAt: number,
) {
  const existing = await ctx.db
    .query('eveningShares')
    .withIndex('owner', (q) => q.eq('ownerId', person._id).eq('nightStartsAt', nightStartsAt))
    .unique();
  if (existing) await ctx.db.delete(existing._id);
}

/** Inbox entries for cheers collapse into one per evening. */
const cheerSource = (nightStartsAt: number) => `cheer:${nightStartsAt}`;

async function cheerRow(
  ctx: Pick<QueryCtx, 'db'>,
  owner: Id<'people'>,
  nightStartsAt: number,
  cheerer: Id<'people'>,
) {
  return ctx.db
    .query('eveningCheers')
    .withIndex('ownerNight', (q) =>
      q.eq('ownerId', owner).eq('nightStartsAt', nightStartsAt).eq('cheererId', cheerer),
    )
    .unique();
}

/** The evening's earliest remaining cheer, or null when nobody cheers it. */
async function firstCheer(ctx: Pick<QueryCtx, 'db'>, owner: Id<'people'>, nightStartsAt: number) {
  const rows = await ctx.db
    .query('eveningCheers')
    .withIndex('ownerNight', (q) => q.eq('ownerId', owner).eq('nightStartsAt', nightStartsAt))
    .take(50);
  return rows.reduce<Doc<'eveningCheers'> | null>(
    (first, row) => (!first || row.createdAt < first.createdAt ? row : first),
    null,
  );
}

const cheerEntry = (ctx: Pick<QueryCtx, 'db'>, owner: Id<'people'>, nightStartsAt: number) =>
  ctx.db
    .query('socialInbox')
    .withIndex('source', (q) =>
      q.eq('recipientId', owner).eq('sourceKey', cheerSource(nightStartsAt)),
    )
    .unique();

/**
 * After a cheer is removed, keeps the owner's one inbox entry for the evening
 * on its earliest remaining cheer, and deletes the entry when none is left.
 * Removal never creates an entry.
 */
export async function syncCheerInbox(
  ctx: Pick<MutationCtx, 'db'>,
  owner: Id<'people'>,
  nightStartsAt: number,
) {
  const entry = await cheerEntry(ctx, owner, nightStartsAt);
  if (!entry) return;
  const first = await firstCheer(ctx, owner, nightStartsAt);
  if (!first) await ctx.db.delete(entry._id);
  else if (entry.actorId !== first.cheererId)
    await ctx.db.patch(entry._id, { actorId: first.cheererId, createdAt: first.createdAt });
}

/**
 * A friend cheers an evening they may see right now, using the same rules as
 * Activity. Cheering never reveals more than the evening already shows.
 */
export async function cheerEvening(
  ctx: MutationCtx,
  viewer: Doc<'people'>,
  friends: { id: Id<'people'>; displayName: string; muted: boolean }[],
  owner: Id<'people'>,
  nightStartsAt: number,
  ghostOff: boolean,
  now = Date.now(),
) {
  assertPersonMayShare(viewer);
  if (!ghostOff) throw new ConvexError('Turn off Ghost mode to cheer.');
  // Only the owner's evenings decide this; reading every friend's is wasted work.
  const ownerFriend = friends.filter((friend) => friend.id === owner);
  const evenings = ownerFriend.length ? await eveningSummaries(ctx, viewer, ownerFriend, now) : [];
  if (
    !evenings.some(
      (evening) =>
        !evening.own && evening.personId === owner && evening.nightStartsAt === nightStartsAt,
    )
  )
    throw new ConvexError('This evening is unavailable.');
  if (await cheerRow(ctx, owner, nightStartsAt, viewer._id)) return;
  await ctx.db.insert('eveningCheers', {
    ownerId: owner,
    nightStartsAt,
    cheererId: viewer._id,
    createdAt: now,
  });
  if (await cheerEntry(ctx, owner, nightStartsAt)) return;
  const entry = {
    recipientId: owner,
    actorId: viewer._id,
    kind: 'cheer' as const,
    sourceKey: cheerSource(nightStartsAt),
    createdAt: now,
  };
  const alerted = await ctx.db
    .query('eveningCheerAlerts')
    .withIndex('ownerNight', (q) => q.eq('ownerId', owner).eq('nightStartsAt', nightStartsAt))
    .unique();
  // Only the first cheer of an evening sends a push. After every cheer was
  // undone, cheering again shows the entry without pushing a second time.
  if (alerted) await ctx.db.insert('socialInbox', entry);
  else {
    await ctx.db.insert('eveningCheerAlerts', { ownerId: owner, nightStartsAt });
    await insertSocialInbox(ctx, entry);
  }
}

export async function uncheerEvening(
  ctx: MutationCtx,
  viewer: Doc<'people'>,
  owner: Id<'people'>,
  nightStartsAt: number,
) {
  const row = await cheerRow(ctx, owner, nightStartsAt, viewer._id);
  if (!row) return;
  await ctx.db.delete(row._id);
  await syncCheerInbox(ctx, owner, nightStartsAt);
}

/** Unfriending or blocking removes the cheers between two people, both ways. */
export async function removeCheersBetween(
  ctx: Pick<MutationCtx, 'db'>,
  a: Id<'people'>,
  b: Id<'people'>,
) {
  for (const [cheerer, owner] of [
    [a, b],
    [b, a],
  ] as const) {
    const rows = await ctx.db
      .query('eveningCheers')
      .withIndex('cheerer', (q) => q.eq('cheererId', cheerer).eq('ownerId', owner))
      .take(50);
    for (const row of rows) {
      await ctx.db.delete(row._id);
      await syncCheerInbox(ctx, owner, row.nightStartsAt);
    }
  }
}

/** Cheers last as long as Activity shows the evening. Bounded per run. */
export async function expireCheers(ctx: MutationCtx, now = Date.now()) {
  const rows = await ctx.db
    .query('eveningCheers')
    .withIndex('night', (q) => q.lt('nightStartsAt', now - EVENING_WINDOW - DAY))
    .take(200);
  for (const row of rows) await ctx.db.delete(row._id);
  const nights = new Set(rows.map((row) => `${row.ownerId}:${row.nightStartsAt}`));
  for (const key of nights) {
    const [owner, night] = key.split(':');
    await syncCheerInbox(ctx, owner as Id<'people'>, Number(night));
  }
  // The push markers go with them; they name nobody but the owner.
  for (const alert of await ctx.db
    .query('eveningCheerAlerts')
    .withIndex('night', (q) => q.lt('nightStartsAt', now - EVENING_WINDOW - DAY))
    .take(200))
    await ctx.db.delete(alert._id);
}
