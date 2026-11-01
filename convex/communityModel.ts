import { venueById } from './venueIdentity';
import { appendPrivacyLedger, assertRestoreAccess } from './privacyLedger';
import { ConvexError } from 'convex/values';
import type { MutationCtx, QueryCtx } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import { hiddenAt } from './socialPolicy';
import { sharingEnabled } from './sharingPolicy';
export const COMMUNITY_POLICY = 'all-time-v1' as const;
const day = 86_400_000;
export function collectionStart() {
  const start = Date.parse(process.env.GAUTE_COMMUNITY_COLLECTION_START ?? '');
  return Number.isFinite(start) && process.env.GAUTE_COMMUNITY_COLLECTION_ENABLED === '1'
    ? start
    : null;
}
const currentState = (ctx: Pick<QueryCtx, 'db'>) =>
  ctx.db
    .query('communityState')
    .withIndex('key', (q) => q.eq('key', 'all-time'))
    .unique();
export async function invalidateCommunity(ctx: MutationCtx) {
  const state = await currentState(ctx);
  if (state) await ctx.db.patch(state._id, { epoch: state.epoch + 1 });
  else if (collectionStart() !== null)
    await ctx.db.insert('communityState', { key: 'all-time', epoch: 1 });
}
export async function setCommunityConsent(
  ctx: MutationCtx,
  ownerId: Id<'people'>,
  enabled: boolean,
  policy: string,
) {
  const start = collectionStart();
  if (enabled && (start === null || policy !== COMMUNITY_POLICY))
    throw new ConvexError('Community contribution is not available.');
  const old = await ctx.db
    .query('communityConsent')
    .withIndex('owner', (q) => q.eq('ownerId', ownerId))
    .unique();
  if (old?.enabled === enabled) return;
  if (!enabled) await appendPrivacyLedger(ctx, { kind: 'community-withdraw', ownerId });
  const data = {
    ownerId,
    enabled,
    generation: (old?.generation ?? 0) + 1,
    consentAt: Date.now(),
    policy: COMMUNITY_POLICY,
  };
  if (old) await ctx.db.patch(old._id, data);
  else await ctx.db.insert('communityConsent', data);
  // Withhold the complete previous release immediately. A global fence avoids
  // leaking the affected venue through a targeted disappearance and is bounded
  // even for a contributor with many years of history.
  await invalidateCommunity(ctx);
}
export async function collectCommunityVisit(ctx: MutationCtx, visit: Doc<'visits'>) {
  const start = collectionStart();
  if (start === null) return;
  const consent = await ctx.db
    .query('communityConsent')
    .withIndex('owner', (q) => q.eq('ownerId', visit.ownerId))
    .unique();
  if (
    !consent?.enabled ||
    visit.audience !== 'friends' ||
    visit.withdrawnAt !== undefined ||
    visit.occurredAt < Math.max(start, consent.consentAt) ||
    (await hiddenAt(ctx, visit.ownerId, visit.occurredAt))
  )
    return;
  const old = await ctx.db
    .query('communityLedger')
    .withIndex('visit', (q) => q.eq('visitId', visit._id))
    .unique();
  if (!old)
    await ctx.db.insert('communityLedger', {
      ownerId: visit.ownerId,
      visitId: visit._id,
      venueId: visit.venueId,
      occurredAt: visit.occurredAt,
      generation: consent.generation,
    });
}
async function eligible(
  ctx: Pick<QueryCtx, 'db'>,
  row: Doc<'communityLedger'>,
  build: Doc<'communityBuilds'>,
) {
  if (row.occurredAt < build.coveredFrom || row.occurredAt >= build.coveredUntil) return false;
  const [consent, person, visit] = await Promise.all([
    ctx.db
      .query('communityConsent')
      .withIndex('owner', (q) => q.eq('ownerId', row.ownerId))
      .unique(),
    ctx.db.get(row.ownerId),
    ctx.db.get(row.visitId),
  ]);
  return Boolean(
    consent?.enabled &&
    consent.generation === row.generation &&
    row.occurredAt >= consent.consentAt &&
    person &&
    person.deletedAt === undefined &&
    person.mergingAt === undefined &&
    !person.mergedInto &&
    person.suspendedAt === undefined &&
    visit &&
    visit.ownerId === row.ownerId &&
    visit.audience === 'friends' &&
    visit.withdrawnAt === undefined &&
    visit.venueId === row.venueId &&
    visit.occurredAt === row.occurredAt &&
    !(await hiddenAt(ctx, row.ownerId, row.occurredAt)),
  );
}
export async function startCommunityBuild(ctx: MutationCtx, now = Date.now()) {
  const from = collectionStart();
  if (from === null) return null;
  let state = await currentState(ctx);
  if (!state) {
    await ctx.db.insert('communityState', { key: 'all-time', epoch: 1 });
    state = await currentState(ctx);
  }
  const active = state?.activeBuild ? await ctx.db.get(state.activeBuild) : null;
  if (active?.state === 'collecting' && active.epoch === state!.epoch) return active._id;
  if (active?.state === 'collecting') await ctx.db.patch(active._id, { state: 'retired' });
  const previous = state?.publishedBuild ? await ctx.db.get(state.publishedBuild) : null;
  const until = Math.floor(now / day) * day - day;
  // One fixed UTC publication window per day. No caller-controlled period or
  // profile filter can be used to obtain a more recent release.
  if (previous?.coveredUntil === until && previous.epoch === state!.epoch) return null;
  const id = await ctx.db.insert('communityBuilds', {
    epoch: state!.epoch,
    startedAt: now,
    coveredFrom: from,
    coveredUntil: until,
    cursor: null,
    state: 'collecting',
  });
  await ctx.db.patch(state!._id, { activeBuild: id });
  return id;
}
export async function advanceCommunityBuild(ctx: MutationCtx, id: Id<'communityBuilds'>) {
  const build = await ctx.db.get(id),
    state = await currentState(ctx);
  if (!build || build.state !== 'collecting') return;
  if (!state || state.epoch !== build.epoch || state.activeBuild !== id) {
    await ctx.db.patch(id, { state: 'retired' });
    return;
  }
  const rows = await ctx.db
    .query('communityLedger')
    .paginate({ numItems: 50, cursor: build.cursor });
  for (const row of rows.page) {
    if (!(await eligible(ctx, row, build))) continue;
    const venue = await venueById(ctx, row.venueId);
    if (!venue) continue;
    const venueId = venue.key;
    const existing = await ctx.db
      .query('communityContributors')
      .withIndex('pair', (q) =>
        q.eq('buildId', id).eq('venueId', venueId).eq('ownerId', row.ownerId),
      )
      .unique();
    if (existing) continue;
    await ctx.db.insert('communityContributors', {
      buildId: id,
      venueId,
      ownerId: row.ownerId,
    });
    const point = await ctx.db
      .query('communityPoints')
      .withIndex('venue', (q) => q.eq('buildId', id).eq('venueId', venueId))
      .unique();
    if (point) await ctx.db.patch(point._id, { contributors: point.contributors + 1 });
    else
      await ctx.db.insert('communityPoints', {
        buildId: id,
        venueId,
        contributors: 1,
      });
  }
  if (!rows.isDone) {
    await ctx.db.patch(id, { cursor: rows.continueCursor });
    return;
  }
  if (state.publishedBuild && state.publishedBuild !== id)
    await ctx.db.patch(state.publishedBuild, { state: 'retired' });
  await ctx.db.patch(id, { state: 'published' });
  await ctx.db.patch(state._id, { publishedBuild: id, activeBuild: undefined });
}
export const popularityBand = (count: number) =>
  count < 5
    ? null
    : count < 10
      ? { label: '5–9 contributing profiles', weight: 1 }
      : count < 20
        ? { label: '10–19 contributing profiles', weight: 2 }
        : count < 50
          ? { label: '20–49 contributing profiles', weight: 3 }
          : { label: '50+ contributing profiles', weight: 4 };
export async function readCommunityPage(ctx: Pick<QueryCtx, 'db'>, cursor: string | null) {
  await assertRestoreAccess(ctx);
  const state = await currentState(ctx),
    build = state?.publishedBuild ? await ctx.db.get(state.publishedBuild) : null;
  if (
    !sharingEnabled() ||
    process.env.GAUTE_COMMUNITY_PUBLISH_ENABLED !== '1' ||
    collectionStart() === null ||
    !state ||
    !build ||
    build.epoch !== state.epoch ||
    build.state !== 'published'
  )
    return {
      page: [],
      isDone: true,
      continueCursor: '',
      coveredFrom: null,
      coveredUntil: null,
      updatedAt: null,
    };
  const rows = await ctx.db
    .query('communityPoints')
    .withIndex('build', (q) => q.eq('buildId', build._id))
    .paginate({ numItems: 50, cursor });
  return {
    ...rows,
    page: rows.page.flatMap((row) => {
      const band = popularityBand(row.contributors);
      return band ? [{ venueId: row.venueId, ...band }] : [];
    }),
    coveredFrom: build.coveredFrom,
    coveredUntil: build.coveredUntil,
    updatedAt: build.startedAt,
  };
}
export async function cleanupCommunity(ctx: MutationCtx) {
  // Retired build evidence never becomes public and is removed in bounded work.
  const build = await ctx.db
    .query('communityBuilds')
    .withIndex('state', (q) => q.eq('state', 'retired'))
    .first();
  if (build) {
    const contributors = await ctx.db
        .query('communityContributors')
        .withIndex('build', (q) => q.eq('buildId', build._id))
        .take(100),
      points = await ctx.db
        .query('communityPoints')
        .withIndex('build', (q) => q.eq('buildId', build._id))
        .take(50);
    for (const row of [...contributors, ...points]) await ctx.db.delete(row._id);
    if (!contributors.length && !points.length) await ctx.db.delete(build._id);
  }
  // Opt-out or a later opt-in never backfills records from a previous grant.
  const state = await currentState(ctx);
  if (!state) return;
  const page = await ctx.db
    .query('communityLedger')
    .paginate({ numItems: 50, cursor: state.cleanupCursor ?? null });
  for (const row of page.page) {
    const consent = await ctx.db
      .query('communityConsent')
      .withIndex('owner', (q) => q.eq('ownerId', row.ownerId))
      .unique();
    const visit = await ctx.db.get(row.visitId);
    if (
      !consent?.enabled ||
      row.generation !== consent.generation ||
      !visit ||
      visit.withdrawnAt !== undefined ||
      visit.audience !== 'friends'
    )
      await ctx.db.delete(row._id);
  }
  await ctx.db.patch(state._id, { cleanupCursor: page.isDone ? null : page.continueCursor });
}
