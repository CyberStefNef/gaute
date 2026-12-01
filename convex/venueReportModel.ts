import { ConvexError } from 'convex/values';
import type { MutationCtx, QueryCtx } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import { checkNearVenue } from '../src/lib/price-proposals';
import type { Position } from '../src/lib/location-accuracy';
import { assertPersonMayShare } from './sharingPolicy';
import { venueById } from './venueIdentity';

const DAY = 86_400_000;
/**
 * Whether the viewer can report this venue closed: `unavailable` until the
 * venue index has its coordinates, `sign-in` for guests and signed-out viewers.
 */
export type VenueReporting = 'ready' | 'sign-in' | 'unavailable';
/** Reports count for two weeks; older ones are deleted. */
export const REPORT_WINDOW = 14 * DAY;
/** Different people needed before the venue page warns and review starts. */
export const REPORT_THRESHOLD = 3;
export const DAILY_REPORT_LIMIT = 20;
/** The operator queue reads at most this many of the window's oldest reports. */
export const PENDING_SCAN_LIMIT = 2000;
const RESOLUTION_RETENTION = 90 * DAY;
const SIGN_IN = 'Continue with Google or Apple in Backup & sync to report that a bar is closed.';

/** Reports from before the last review of this venue no longer count. */
async function since(ctx: Pick<QueryCtx, 'db'>, venueId: string, now: number) {
  const resolution = await ctx.db
    .query('venueReportResolutions')
    .withIndex('venue', (q) => q.eq('venueId', venueId))
    .order('desc')
    .first();
  return Math.max(now - REPORT_WINDOW, resolution ? resolution.resolvedAt + 1 : 0);
}

// A person has at most one row per venue, so rows are reporters and the
// warning needs only the first REPORT_THRESHOLD of them.
async function overThreshold(ctx: Pick<QueryCtx, 'db'>, venueId: string, from: number) {
  const rows = await ctx.db
    .query('venueReports')
    .withIndex('venue', (q) => q.eq('venueId', venueId).gte('createdAt', from))
    .take(REPORT_THRESHOLD);
  return rows.length >= REPORT_THRESHOLD;
}

function ownReport(ctx: Pick<QueryCtx, 'db'>, person: Id<'people'>, venueId: string) {
  return ctx.db
    .query('venueReports')
    .withIndex('reporter', (q) => q.eq('reporterId', person).eq('venueId', venueId))
    .unique();
}

const placed = (venue: Doc<'venues'> | null) =>
  Boolean(venue && Number.isFinite(venue.latitude) && Number.isFinite(venue.longitude));

/**
 * A signed-in person at the bar reports that it is closed. One current report
 * per person and bar. Wrong prices go through price proposals instead.
 */
export async function reportVenue(
  ctx: MutationCtx,
  person: Doc<'people'>,
  venueId: string,
  position: Position,
  guest: boolean,
  now = Date.now(),
) {
  // Guest accounts are free to create, so one person could vote many times.
  if (guest) throw new ConvexError(SIGN_IN);
  assertPersonMayShare(person);
  const venue = await venueById(ctx, venueId);
  if (!venue) throw new ConvexError('This venue is unavailable.');
  try {
    checkNearVenue(venue, position, now, 'Move closer to the bar to report it.');
  } catch (error) {
    throw new ConvexError(error instanceof Error ? error.message : 'Location unavailable.');
  }
  const existing = await ownReport(ctx, person._id, venue.key);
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
      createdAt: now,
    });
}

export async function withdrawVenueReport(ctx: MutationCtx, person: Id<'people'>, venueId: string) {
  const venue = await venueById(ctx, venueId);
  const row = await ownReport(ctx, person, venue?.key ?? venueId);
  if (row) await ctx.db.delete(row._id);
}

/**
 * What a venue page shows: whether several people recently reported it closed,
 * whether the viewer's own report is current and whether the viewer can report.
 * Never who reported or how many.
 */
export async function venueReportSummary(
  ctx: Pick<QueryCtx, 'db'>,
  venueId: string,
  viewer: { id: Id<'people'>; guest: boolean } | null,
  now = Date.now(),
) {
  const venue = await venueById(ctx, venueId);
  const key = venue?.key ?? venueId;
  const reporting: VenueReporting = !placed(venue)
    ? 'unavailable'
    : !viewer || viewer.guest
      ? 'sign-in'
      : 'ready';
  const from = await since(ctx, key, now);
  const own = viewer ? await ownReport(ctx, viewer.id, key) : null;
  return {
    closed: await overThreshold(ctx, key, from),
    mine: Boolean(own && own.createdAt >= from),
    reporting,
  };
}

/** Operator queue: venues over the threshold, oldest first. */
export async function pendingVenueReports(ctx: Pick<QueryCtx, 'db'>, now = Date.now()) {
  const recent = await ctx.db
    .query('venueReports')
    .withIndex('created', (q) => q.gte('createdAt', now - REPORT_WINDOW))
    .take(PENDING_SCAN_LIMIT);
  const groups = new Map<string, number[]>();
  for (const row of recent)
    groups.set(row.venueId, [...(groups.get(row.venueId) ?? []), row.createdAt]);
  const pending = [];
  for (const [venueId, all] of groups) {
    if (all.length < REPORT_THRESHOLD) continue;
    const from = await since(ctx, venueId, now);
    const times = all.filter((time) => time >= from);
    if (times.length < REPORT_THRESHOLD) continue;
    pending.push({
      venueId,
      venueName: (await venueById(ctx, venueId))?.name ?? venueId,
      reporters: times.length,
      firstAt: Math.min(...times),
      lastAt: Math.max(...times),
    });
  }
  return pending.sort((a, b) => a.firstAt - b.firstAt).slice(0, 200);
}

export async function resolveVenueReports(
  ctx: MutationCtx,
  venueId: string,
  outcome: 'confirmed' | 'still-right',
  now = Date.now(),
) {
  // A mistyped ID would otherwise record a review that clears nothing. A venue
  // that left the index can still be resolved while its reports last.
  const venueKey = (await venueById(ctx, venueId))?.key;
  const key = venueKey ?? venueId;
  const reported = await ctx.db
    .query('venueReports')
    .withIndex('venue', (q) => q.eq('venueId', key))
    .first();
  // Operators run this from the CLI, which hides thrown error messages, so
  // the refusal is a readable result.
  if (!venueKey && !reported)
    return { resolved: false, reason: 'Resolve a venue ID listed by venueReports:pending.' };
  await ctx.db.insert('venueReportResolutions', { venueId: key, outcome, resolvedAt: now });
  return { resolved: true, venueId: key, outcome };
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
