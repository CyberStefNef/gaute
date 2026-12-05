import { ConvexError } from 'convex/values';
import type { MutationCtx, QueryCtx } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import { sharingEnabled, assertPersonMayShare } from './sharingPolicy';
import { venueById } from './venueIdentity';
import { popularRouteKeys, ROUTE_STOPS } from './communityModel';

const DAY = 86_400_000;
/** Distinct-place milestones. Exploration only: never drinks, money or streaks. */
export const MILESTONES = [10, 25, 50, 100] as const;
/** A night needs at least this many different bars to count as a record. */
export const MIN_RECORD_BARS = 3;

async function hash(value: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function nightVisits(ctx: Pick<QueryCtx, 'db'>, owner: Id<'people'>, startsAt: number) {
  const visits = await ctx.db
    .query('visits')
    .withIndex('ownerTime', (q) =>
      q
        .eq('ownerId', owner)
        .gte('occurredAt', startsAt)
        .lt('occurredAt', startsAt + DAY),
    )
    .take(200);
  return visits.filter((visit) => visit.night.startsAt === startsAt);
}

async function removeAchievement(ctx: MutationCtx, achievement: Doc<'achievements'>) {
  // Every link goes, however many times the record was shared.
  for (;;) {
    const shares = await ctx.db
      .query('achievementShares')
      .withIndex('achievement', (q) => q.eq('achievementId', achievement._id))
      .take(100);
    if (!shares.length) break;
    for (const share of shares) await ctx.db.delete(share._id);
  }
  await ctx.db.delete(achievement._id);
}

/** The record's link that is still public, if any. At most one is active. */
function activeShare(ctx: Pick<QueryCtx, 'db'>, achievementId: Id<'achievements'>) {
  return ctx.db
    .query('achievementShares')
    .withIndex('achievement', (q) =>
      q.eq('achievementId', achievementId).eq('revokedAt', undefined),
    )
    .first();
}

/**
 * Before a person's first record, earlier history sets the bar: a night from
 * before achievements existed still counts. Bounded to recent visits.
 */
async function historicalBest(ctx: Pick<QueryCtx, 'db'>, owner: Id<'people'>, before: number) {
  const visits = await ctx.db
    .query('visits')
    .withIndex('ownerTime', (q) => q.eq('ownerId', owner).lt('occurredAt', before))
    .order('desc')
    .take(500);
  const nights = new Map<number, Set<string>>();
  for (const visit of visits) {
    if (visit.night.startsAt === before) continue;
    const bars = nights.get(visit.night.startsAt) ?? new Set();
    bars.add(visit.venueId);
    nights.set(visit.night.startsAt, bars);
  }
  return Math.max(0, ...[...nights.values()].map((bars) => bars.size));
}

/**
 * Keeps the record for one night consistent with its visits. A night is a
 * record while it has more different bars than every other recorded night.
 * Returns the achievement only when this call newly created it.
 */
async function updateNightRecord(
  ctx: MutationCtx,
  owner: Id<'people'>,
  nightStartsAt: number,
  now: number,
) {
  const visits = await nightVisits(ctx, owner, nightStartsAt);
  const bars = new Set(visits.map((visit) => visit.venueId)).size;
  const key = 'night-record:' + nightStartsAt;
  const existing = await ctx.db
    .query('achievements')
    .withIndex('ownerKey', (q) => q.eq('ownerId', owner).eq('key', key))
    .unique();
  // Too few bars for any record: skip reading the rest of the history.
  if (bars < MIN_RECORD_BARS) {
    if (existing) {
      await removeAchievement(ctx, existing);
      await promoteBestNight(ctx, owner, now);
    }
    return null;
  }
  const best = (
    await ctx.db
      .query('achievements')
      .withIndex('ownerKind', (q) => q.eq('ownerId', owner).eq('kind', 'night-record'))
      .order('desc')
      .take(2)
  ).find((row) => row.key !== key);
  const threshold = Math.max(
    MIN_RECORD_BARS - 1,
    best?.value ?? (await historicalBest(ctx, owner, nightStartsAt)),
  );
  if (bars <= threshold) {
    if (existing) {
      await removeAchievement(ctx, existing);
      await promoteBestNight(ctx, owner, now);
    }
    return null;
  }
  if (existing) {
    if (existing.value !== bars) {
      await ctx.db.patch(existing._id, { value: bars });
      if (bars < existing.value) await promoteBestNight(ctx, owner, now);
    }
    return null;
  }
  return insertNightRecord(ctx, owner, visits, bars, now);
}

function insertNightRecord(
  ctx: MutationCtx,
  owner: Id<'people'>,
  visits: Doc<'visits'>[],
  bars: number,
  now: number,
) {
  const night = visits[0].night;
  return ctx.db.insert('achievements', {
    ownerId: owner,
    kind: 'night-record',
    key: 'night-record:' + night.startsAt,
    value: bars,
    nightStartsAt: night.startsAt,
    nightExpiresAt: night.expiresAt,
    nightDate: night.date,
    occurredAt: Math.max(...visits.map((visit) => visit.occurredAt)),
    createdAt: now,
  });
}

/**
 * After a record lost bars, another recent night may now be the best one.
 * Bounded to recent history, like the first record's threshold.
 */
async function promoteBestNight(ctx: MutationCtx, owner: Id<'people'>, now: number) {
  const recorded = await ctx.db
    .query('achievements')
    .withIndex('ownerKind', (q) => q.eq('ownerId', owner).eq('kind', 'night-record'))
    .order('desc')
    .first();
  const visits = await ctx.db
    .query('visits')
    .withIndex('ownerTime', (q) => q.eq('ownerId', owner))
    .order('desc')
    .take(500);
  const nights = new Map<number, Doc<'visits'>[]>();
  for (const visit of visits)
    nights.set(visit.night.startsAt, [...(nights.get(visit.night.startsAt) ?? []), visit]);
  let best: { visits: Doc<'visits'>[]; bars: number } | null = null;
  for (const night of nights.values()) {
    const bars = new Set(night.map((visit) => visit.venueId)).size;
    // The earliest of equal nights set the record first.
    if (
      !best ||
      bars > best.bars ||
      (bars === best.bars && night[0].occurredAt < best.visits[0].occurredAt)
    )
      best = { visits: night, bars };
  }
  if (!best || best.bars < MIN_RECORD_BARS || best.bars <= (recorded?.value ?? 0)) return;
  const key = 'night-record:' + best.visits[0].night.startsAt;
  const existing = await ctx.db
    .query('achievements')
    .withIndex('ownerKey', (q) => q.eq('ownerId', owner).eq('key', key))
    .unique();
  if (existing) await ctx.db.patch(existing._id, { value: best.bars });
  else await insertNightRecord(ctx, owner, best.visits, best.bars, now);
}

async function updateMilestones(
  ctx: MutationCtx,
  owner: Id<'people'>,
  places: Doc<'personalPlaces'>[],
  now: number,
) {
  // The Nth first visit is when the Nth-place milestone was reached, even for
  // history from before achievements existed.
  const firstVisits = places.map((place) => place.firstVisitAt).sort((a, b) => a - b);
  const count = firstVisits.length;
  const created: Id<'achievements'>[] = [];
  for (const value of MILESTONES) {
    const key = 'milestone:' + value;
    const existing = await ctx.db
      .query('achievements')
      .withIndex('ownerKey', (q) => q.eq('ownerId', owner).eq('key', key))
      .unique();
    if (count >= value && !existing)
      created.push(
        await ctx.db.insert('achievements', {
          ownerId: owner,
          kind: 'milestone',
          key,
          value,
          occurredAt: firstVisits[value - 1],
          createdAt: now,
        }),
      );
    else if (count < value && existing) await removeAchievement(ctx, existing);
  }
  return created;
}

/** Places read when grouping by city; enough for any real visit history. */
const CITY_PLACE_LIMIT = 1000;

/**
 * One achievement per city: the first evening there, including a person's
 * first city. Places learn their city from the catalogue's venue index once;
 * a venue the index cannot place does not count.
 */
async function updateFirstCities(
  ctx: MutationCtx,
  owner: Id<'people'>,
  places: Doc<'personalPlaces'>[],
  now: number,
) {
  const first = new Map<string, Doc<'personalPlaces'>>();
  for (const place of places) {
    let city = place.city;
    if (city === undefined) {
      city = (await venueById(ctx, place.venueId))?.city;
      if (city) await ctx.db.patch(place._id, { city });
    }
    if (!city) continue;
    const earliest = first.get(city);
    if (!earliest || place.firstVisitAt < earliest.firstVisitAt) first.set(city, place);
  }
  const order = [...first.entries()].sort(([, a], [, b]) => a.firstVisitAt - b.firstVisitAt);
  const existing = await ctx.db
    .query('achievements')
    .withIndex('ownerKind', (q) => q.eq('ownerId', owner).eq('kind', 'first-city'))
    .take(CITY_PLACE_LIMIT);
  const created: Id<'achievements'>[] = [];
  for (const row of existing)
    if (!row.city || !first.has(row.city)) await removeAchievement(ctx, row);
  for (const [index, [city, place]] of order.entries()) {
    const row = existing.find((candidate) => candidate.city === city);
    if (row?.occurredAt === place.firstVisitAt) {
      if (row.value !== index + 1) await ctx.db.patch(row._id, { value: index + 1 });
      continue;
    }
    const visit = await ctx.db
      .query('visits')
      .withIndex('ownerVenueTime', (q) =>
        q.eq('ownerId', owner).eq('venueId', place.venueId).eq('occurredAt', place.firstVisitAt),
      )
      .first();
    const fields = {
      value: index + 1,
      occurredAt: place.firstVisitAt,
      nightStartsAt: visit?.night.startsAt,
      nightExpiresAt: visit?.night.expiresAt,
      nightDate: visit?.night.date,
    };
    // An earlier visit found later (a correction) moves the date, not the link.
    if (row) await ctx.db.patch(row._id, fields);
    else
      created.push(
        await ctx.db.insert('achievements', {
          ownerId: owner,
          kind: 'first-city',
          key: 'first-city:' + city,
          city,
          createdAt: now,
          ...fields,
        }),
      );
  }
  return created;
}

const ROUTE_PREFIX = 'route-completed:';
/** Venue IDs of a completed route, from its achievement key. */
export const routeVenueIds = (key: string) =>
  key.startsWith(ROUTE_PREFIX) ? key.slice(ROUTE_PREFIX.length).split('>') : [];

/**
 * A night completes a popular route when its consecutive stops contain one.
 * Each route counts once, on the first night it was walked; a night earns at
 * most its longest route. Corrections re-check the night and withdraw it.
 */
async function updateCompletedRoute(
  ctx: MutationCtx,
  owner: Id<'people'>,
  nightStartsAt: number,
  now: number,
) {
  // Like a night record, a completion stays the owner's own after a stop is
  // withdrawn from friends; the public page then hides the route's stops.
  const visits = (await nightVisits(ctx, owner, nightStartsAt)).sort(
    (a, b) => a.occurredAt - b.occurredAt,
  );
  const stops: string[] = [];
  for (const visit of visits) if (stops.at(-1) !== visit.venueId) stops.push(visit.venueId);
  const windows: string[] = [];
  for (let length = ROUTE_STOPS.max; length >= ROUTE_STOPS.min; length--)
    for (let start = 0; start + length <= stops.length; start++) {
      const venueIds = stops.slice(start, start + length);
      // Popular routes never revisit a stop, so neither does a completion.
      if (new Set(venueIds).size === length) windows.push(venueIds.join('>'));
    }
  const earned = await ctx.db
    .query('achievements')
    .withIndex('ownerKind', (q) => q.eq('ownerId', owner).eq('kind', 'route-completed'))
    .take(200);
  const popular = windows.length ? await popularRouteKeys(ctx, windows) : new Set<string>();
  // A route walked inside a longer one on another night is already done.
  const done = (key: string) =>
    earned.some(
      (row) =>
        row.nightStartsAt !== nightStartsAt &&
        `>${row.key.slice(ROUTE_PREFIX.length)}>`.includes(`>${key}>`),
    );
  // Longest first: `windows` is ordered by length, then by position.
  const routeKey = windows.find((key) => popular.has(key) && !done(key));
  for (const row of earned)
    if (row.nightStartsAt === nightStartsAt && row.key !== ROUTE_PREFIX + routeKey)
      await removeAchievement(ctx, row);
  if (!routeKey || earned.some((row) => row.key === ROUTE_PREFIX + routeKey)) return null;
  const venueIds = routeKey.split('>');
  const night = visits[0].night;
  return ctx.db.insert('achievements', {
    ownerId: owner,
    kind: 'route-completed',
    key: ROUTE_PREFIX + routeKey,
    value: venueIds.length,
    nightStartsAt,
    nightExpiresAt: night.expiresAt,
    nightDate: night.date,
    occurredAt: Math.max(
      ...visits.filter((visit) => venueIds.includes(visit.venueId)).map((v) => v.occurredAt),
    ),
    createdAt: now,
  });
}

/**
 * Recalculates after a visit is added, corrected or removed. Corrections and
 * removals can withdraw an achievement and its public links. The app toasts
 * only achievements whose own moment was the last few minutes.
 */
export async function refreshAchievements(
  ctx: MutationCtx,
  owner: Id<'people'>,
  nights: number[],
  now = Date.now(),
) {
  const created: Id<'achievements'>[] = [];
  for (const night of new Set(nights)) {
    const id = await updateNightRecord(ctx, owner, night, now);
    if (id) created.push(id);
    const route = await updateCompletedRoute(ctx, owner, night, now);
    if (route) created.push(route);
  }
  // Newest places first, so a very long history drops its oldest places.
  const places = await ctx.db
    .query('personalPlaces')
    .withIndex('ownerLast', (q) => q.eq('ownerId', owner))
    .order('desc')
    .take(CITY_PLACE_LIMIT);
  created.push(...(await updateMilestones(ctx, owner, places, now)));
  created.push(...(await updateFirstCities(ctx, owner, places, now)));
  return created;
}

export function publicAchievement(row: Doc<'achievements'>) {
  return {
    id: row._id,
    kind: row.kind,
    value: row.value,
    nightDate: row.nightDate ?? null,
    nightStartsAt: row.nightStartsAt ?? null,
    city: row.city ?? null,
    occurredAt: row.occurredAt,
    createdAt: row.createdAt,
  };
}

export async function ownAchievements(ctx: Pick<QueryCtx, 'db'>, owner: Id<'people'>) {
  const rows = await ctx.db
    .query('achievements')
    .withIndex('owner', (q) => q.eq('ownerId', owner))
    .order('desc')
    .take(50);
  const result = [];
  for (const row of rows) {
    const share = await activeShare(ctx, row._id);
    result.push({
      ...publicAchievement(row),
      shared: Boolean(share),
      showVenues: share?.showVenues ?? false,
    });
  }
  return result;
}

/** Returns the only copy of the link token; the server keeps its hash. */
export async function shareAchievement(
  ctx: MutationCtx,
  person: Doc<'people'>,
  achievementId: Id<'achievements'>,
  showVenues: boolean,
  now = Date.now(),
) {
  assertPersonMayShare(person);
  if (!person.displayName) throw new ConvexError('Choose a display name before sharing.');
  const achievement = await ctx.db.get(achievementId);
  if (!achievement || achievement.ownerId !== person._id)
    throw new ConvexError('This record is unavailable.');
  await revokeAchievementShares(ctx, person, achievementId, now);
  const token = (crypto.randomUUID() + crypto.randomUUID()).replace(/-/g, '');
  await ctx.db.insert('achievementShares', {
    ownerId: person._id,
    achievementId,
    tokenHash: await hash(token),
    showVenues:
      (achievement.kind === 'night-record' || achievement.kind === 'route-completed') && showVenues,
    createdAt: now,
  });
  return { token };
}

export async function revokeAchievementShares(
  ctx: MutationCtx,
  person: Doc<'people'>,
  achievementId: Id<'achievements'>,
  now = Date.now(),
) {
  for (;;) {
    const share = await activeShare(ctx, achievementId);
    if (!share || share.ownerId !== person._id) break;
    await ctx.db.patch(share._id, { revokedAt: now });
  }
}

/**
 * The only fields a public record page may show. Venue names appear only when
 * the owner chose them and the evening's morning boundary has passed.
 */
export async function publicRecord(ctx: Pick<QueryCtx, 'db'>, token: string, now = Date.now()) {
  if (!sharingEnabled() || !/^[0-9a-f]{64}$/.test(token)) return null;
  const tokenHash = await hash(token);
  const share = await ctx.db
    .query('achievementShares')
    .withIndex('token', (q) => q.eq('tokenHash', tokenHash))
    .unique();
  if (!share || share.revokedAt !== undefined) return null;
  const [owner, achievement] = await Promise.all([
    ctx.db.get(share.ownerId),
    ctx.db.get(share.achievementId),
  ]);
  if (
    !owner ||
    !achievement ||
    owner.deletedAt !== undefined ||
    owner.mergingAt !== undefined ||
    owner.suspendedAt !== undefined ||
    !owner.displayName
  )
    return null;
  const ended = achievement.nightExpiresAt === undefined || achievement.nightExpiresAt <= now;
  const routeIds = routeVenueIds(achievement.key);
  const shown =
    share.showVenues && ended && achievement.nightStartsAt !== undefined
      ? (await nightVisits(ctx, owner._id, achievement.nightStartsAt)).filter(
          (visit) => visit.audience !== 'private' && visit.withdrawnAt === undefined,
        )
      : [];
  const venues =
    !share.showVenues || !ended
      ? []
      : routeIds.length
        ? // A completed route names only its own stops, and only when every one
          // of them was a shared, unwithdrawn visit that night.
          routeIds.every((id) => shown.some((visit) => visit.venueId === id))
          ? routeIds.map((id) => shown.find((visit) => visit.venueId === id)!.venueName)
          : []
        : [
            ...new Set(
              shown.sort((a, b) => a.occurredAt - b.occurredAt).map((visit) => visit.venueName),
            ),
          ];
  return {
    firstName: owner.displayName.trim().split(/\s+/)[0],
    kind: achievement.kind,
    value: achievement.value,
    date: achievement.nightDate ?? new Date(achievement.occurredAt).toISOString().slice(0, 10),
    live: !ended,
    // A new city says where someone is, so it waits for the evening to end.
    city: ended ? (achievement.city ?? null) : null,
    venues,
  };
}
