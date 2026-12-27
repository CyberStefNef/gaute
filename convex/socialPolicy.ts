import { sharingEnabled } from './sharingPolicy';
import { makeFunctionReference } from 'convex/server';
import type { MutationCtx, QueryCtx } from './_generated/server';
import type { Id, Doc } from './_generated/dataModel';

// Queries do not run again because time passes: an open app keeps showing an
// expired status until its row is deleted, so the deletion is scheduled exactly.
export const scheduleSocialExpiry = (ctx: MutationCtx, at: number) =>
  ctx.scheduler.runAt(at, makeFunctionReference<'mutation'>('social:expire'), {});
export const socialPair = (a: string, b: string) => [a, b].sort().join(':');
export async function blocked(ctx: Pick<QueryCtx, 'db'>, a: Id<'people'>, b: Id<'people'>) {
  const directions = await Promise.all(
    [
      [a, b],
      [b, a],
    ].map(([ownerId, otherId]) =>
      ctx.db
        .query('personBlocks')
        .withIndex('pair', (q) => q.eq('ownerId', ownerId).eq('otherId', otherId))
        .unique(),
    ),
  );
  return directions.some(Boolean);
}
export async function friendship(ctx: Pick<QueryCtx, 'db'>, a: Id<'people'>, b: Id<'people'>) {
  return ctx.db
    .query('friendships')
    .withIndex('pair', (q) => q.eq('pair', socialPair(a, b)))
    .unique();
}
export async function hiddenAt(
  ctx: Pick<QueryCtx, 'db'>,
  ownerId: Id<'people'>,
  occurredAt: number,
) {
  // The writer merges overlapping intervals. The last start is sufficient and
  // remains private after the active Ghost setting expires or is turned off.
  const period = await ctx.db
    .query('hiddenPeriods')
    .withIndex('ownerStart', (q) => q.eq('ownerId', ownerId).lte('startsAt', occurredAt))
    .order('desc')
    .first();
  return Boolean(period && occurredAt < period.endsAt);
}
export async function maySeeVisit(
  ctx: Pick<QueryCtx, 'db'>,
  viewer: Id<'people'>,
  visit: Doc<'visits'>,
) {
  if (viewer === visit.ownerId) return true;
  if (!sharingEnabled() || visit.audience !== 'friends' || visit.withdrawnAt !== undefined)
    return false;
  const owner = await ctx.db.get(visit.ownerId);
  if (
    !owner ||
    owner.deletedAt !== undefined ||
    owner.mergingAt !== undefined ||
    owner.suspendedAt !== undefined ||
    visit.shareRevision <= (owner.publicCutoff ?? 0) ||
    (await blocked(ctx, viewer, visit.ownerId)) ||
    (await hiddenAt(ctx, visit.ownerId, visit.occurredAt))
  )
    return false;
  const relation = await friendship(ctx, viewer, visit.ownerId);
  return (
    relation?.state === 'accepted' &&
    visit.sharedAt !== undefined &&
    visit.shareRevision >
      (relation.left === visit.ownerId ? relation.leftCutoff : relation.rightCutoff)
  );
}

export async function sharedFriendHistory(
  ctx: Pick<QueryCtx, 'db'>,
  viewer: Id<'people'>,
  owner: Id<'people'>,
) {
  const relation = await friendship(ctx, viewer, owner);
  if (relation?.state !== 'accepted') return [];
  const cutoff = relation.left === owner ? relation.leftCutoff : relation.rightCutoff;
  const rows = await ctx.db
    .query('visits')
    .withIndex('ownerAudienceRevision', (q) =>
      q.eq('ownerId', owner).eq('audience', 'friends').gt('shareRevision', cutoff),
    )
    .order('desc')
    .take(500);
  const result = [];
  for (const visit of rows) {
    if (
      (visit.night.expiresAt > Date.now() &&
        (visit.endedAt ?? Number.MAX_SAFE_INTEGER) > Date.now()) ||
      !(await maySeeVisit(ctx, viewer, visit))
    )
      continue;
    result.push({
      venueId: visit.venueId,
      venueName: visit.venueName,
      occurredAt: visit.occurredAt,
    });
  }
  // No raw scan count, arbitrary time filter or cursor can reveal hidden rows.
  return result.sort((a, b) => b.occurredAt - a.occurredAt).slice(0, 30);
}
