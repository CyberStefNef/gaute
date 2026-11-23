import { ConvexError } from 'convex/values';
import type { MutationCtx, QueryCtx } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import { checkNearVenue } from '../src/lib/price-proposals';
import type { Position } from '../src/lib/location-accuracy';
import { assertPersonMayShare } from './sharingPolicy';
import { venueById } from './venueIdentity';

const DAY = 86_400_000;
export type VenueReportKind = 'closed' | 'prices';
/** Reports count for two weeks; older ones are deleted. */
export const REPORT_WINDOW = 14 * DAY;
/** Different people needed before the venue page warns and review starts. */
export const REPORT_THRESHOLD = 3;
export const DAILY_REPORT_LIMIT = 20;
const RESOLUTION_RETENTION = 90 * DAY;

async function since(
  ctx: Pick<QueryCtx, 'db'>,
  venueId: string,
  kind: VenueReportKind,
  now: number,
) {
  const resolution = await ctx.db
    .query('venueReportResolutions')
    .withIndex('venueKind', (q) => q.eq('venueId', venueId).eq('kind', kind))
    .order('desc')
    .first();
  return Math.max(now - REPORT_WINDOW, resolution ? resolution.resolvedAt + 1 : 0);
}

async function activeReports(
  ctx: Pick<QueryCtx, 'db'>,
  venueId: string,
  kind: VenueReportKind,
  now: number,
) {
  const from = await since(ctx, venueId, kind, now);
  return ctx.db
    .query('venueReports')
    .withIndex('venueKind', (q) => q.eq('venueId', venueId).eq('kind', kind).gte('createdAt', from))
    .take(200);
}

/**
 * A signed-in person at the bar reports that it is closed, or that prices no
 * longer match. One current report per person, bar and kind.
 */
export async function reportVenue(
  ctx: MutationCtx,
  person: Doc<'people'>,
  venueId: string,
  kind: VenueReportKind,
  position: Position,
  guest: boolean,
  now = Date.now(),
) {
  // Guest accounts are free to create, so one person could vote many times.
  if (guest) throw new ConvexError('Sign in with an account to report a bar.');
  assertPersonMayShare(person);
  const venue = await venueById(ctx, venueId);
  if (!venue) throw new ConvexError('This venue is unavailable.');
  try {
    checkNearVenue(venue, position, now, 'Move closer to the bar to report it.');
  } catch (error) {
    throw new ConvexError(error instanceof Error ? error.message : 'Location unavailable.');
  }
  const existing = await ctx.db
    .query('venueReports')
    .withIndex('reporter', (q) =>
      q.eq('reporterId', person._id).eq('venueId', venue.key).eq('kind', kind),
    )
    .unique();
  const today = await ctx.db
    .query('venueReports')
    .withIndex('reporterTime', (q) => q.eq('reporterId', person._id).gte('createdAt', now - DAY))
    .take(DAILY_REPORT_LIMIT + 1);
  if (today.filter((row) => row._id !== existing?._id).length >= DAILY_REPORT_LIMIT)
    throw new ConvexError('You have reported many bars today. Try again tomorrow.');
  if (existing) await ctx.db.patch(existing._id, { createdAt: now });
  else
    await ctx.db.insert('venueReports', {
      venueId: venue.key,
      reporterId: person._id,
      kind,
      createdAt: now,
    });
}

export async function withdrawVenueReport(
  ctx: MutationCtx,
  person: Id<'people'>,
  venueId: string,
  kind: VenueReportKind,
) {
  const venue = await venueById(ctx, venueId);
  const row = await ctx.db
    .query('venueReports')
    .withIndex('reporter', (q) =>
      q
        .eq('reporterId', person)
        .eq('venueId', venue?.key ?? venueId)
        .eq('kind', kind),
    )
    .unique();
  if (row) await ctx.db.delete(row._id);
}

/**
 * What a venue page shows: whether several people recently reported it, and
 * the viewer's own reports. Never who reported or how many.
 */
export async function venueReportSummary(
  ctx: Pick<QueryCtx, 'db'>,
  venueId: string,
  viewer: Id<'people'> | null,
  now = Date.now(),
) {
  const venue = await venueById(ctx, venueId);
  const key = venue?.key ?? venueId;
  const result = { closed: false, prices: false, mine: { closed: false, prices: false } };
  for (const kind of ['closed', 'prices'] as const) {
    const rows = await activeReports(ctx, key, kind, now);
    result[kind] = new Set(rows.map((row) => row.reporterId)).size >= REPORT_THRESHOLD;
    result.mine[kind] = Boolean(viewer && rows.some((row) => row.reporterId === viewer));
  }
  return result;
}

/** Operator queue: venues over the threshold, oldest first. */
export async function pendingVenueReports(ctx: Pick<QueryCtx, 'db'>, now = Date.now()) {
  const recent = await ctx.db
    .query('venueReports')
    .withIndex('created', (q) => q.gte('createdAt', now - REPORT_WINDOW))
    .take(5000);
  const groups = new Map<string, { venueId: string; kind: VenueReportKind }>();
  for (const row of recent) groups.set(`${row.kind}:${row.venueId}`, row);
  const pending = [];
  for (const { venueId, kind } of groups.values()) {
    const rows = await activeReports(ctx, venueId, kind, now);
    const reporters = new Set(rows.map((row) => row.reporterId)).size;
    if (reporters < REPORT_THRESHOLD) continue;
    const times = rows.map((row) => row.createdAt);
    pending.push({
      venueId,
      venueName: (await venueById(ctx, venueId))?.name ?? venueId,
      kind,
      reporters,
      firstAt: Math.min(...times),
      lastAt: Math.max(...times),
    });
  }
  return pending.sort((a, b) => a.firstAt - b.firstAt).slice(0, 200);
}

export async function resolveVenueReports(
  ctx: MutationCtx,
  venueId: string,
  kind: VenueReportKind,
  outcome: 'confirmed' | 'still-right',
  now = Date.now(),
) {
  await ctx.db.insert('venueReportResolutions', { venueId, kind, outcome, resolvedAt: now });
}

export async function expireVenueReports(ctx: MutationCtx, now = Date.now()) {
  for (const row of await ctx.db
    .query('venueReports')
    .withIndex('created', (q) => q.lt('createdAt', now - REPORT_WINDOW))
    .take(200))
    await ctx.db.delete(row._id);
  for (const row of await ctx.db
    .query('venueReportResolutions')
    .withIndex('resolved', (q) => q.lt('resolvedAt', now - RESOLUTION_RETENTION))
    .take(200))
    await ctx.db.delete(row._id);
}
