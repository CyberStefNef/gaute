import { venueById } from './venueIdentity';
import { appendPrivacyLedger, assertRestoreAccess } from './privacyLedger';
import { ConvexError } from 'convex/values';
import type { MutationCtx, QueryCtx } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import { hiddenAt } from './socialPolicy';
import { sharingEnabled } from './sharingPolicy';
import { findCityForVenue, isCanonicalCityId } from '../src/lib/cities';
export const COMMUNITY_POLICY = 'all-time-v1' as const;
const day = 86_400_000;
/** Contributions count from the public launch; earlier visits are never backfilled. */
export const COMMUNITY_LAUNCH = '2026-11-06T00:00:00Z';
export function collectionStart() {
  return Date.parse(process.env.GAUTE_COMMUNITY_COLLECTION_START || COMMUNITY_LAUNCH);
}
const currentState = (ctx: Pick<QueryCtx, 'db'>) =>
  ctx.db
    .query('communityState')
    .withIndex('key', (q) => q.eq('key', 'all-time'))
    .unique();
export async function invalidateCommunity(ctx: MutationCtx) {
  const state = await currentState(ctx);
  if (state) await ctx.db.patch(state._id, { epoch: state.epoch + 1 });
  else await ctx.db.insert('communityState', { key: 'all-time', epoch: 1 });
}
export async function setCommunityConsent(
  ctx: MutationCtx,
  ownerId: Id<'people'>,
  enabled: boolean,
  policy: string,
) {
  if (enabled && policy !== COMMUNITY_POLICY)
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
export const ROUTE_STOPS = { min: 2, max: 4 } as const;
/**
 * The ordered bars an eligible contributor visited before this visit on the
 * same evening, ending here. Every earlier stop must itself be eligible.
 */
/** The current catalogue venue and its city, as the heatmap counts it. */
async function routeStop(ctx: Pick<QueryCtx, 'db'>, venueId: string) {
  const venue = await venueById(ctx, venueId).catch(() => null);
  if (!venue) return null;
  // The catalogue's venue index names the city; older rows infer it from the ID.
  return { id: venue.key, city: venue.city ?? findCityForVenue({ id: venue.key })?.id };
}
async function routeEndingAt(
  ctx: Pick<QueryCtx, 'db'>,
  row: Doc<'communityLedger'>,
  build: Doc<'communityBuilds'>,
) {
  const visit = (await ctx.db.get(row.visitId))!;
  const last = await routeStop(ctx, visit.venueId);
  if (!last) return { venues: [], city: undefined };
  const earlier = await ctx.db
    .query('visits')
    .withIndex('ownerTime', (q) =>
      q
        .eq('ownerId', row.ownerId)
        .gte('occurredAt', visit.night.startsAt)
        .lt('occurredAt', visit.occurredAt),
    )
    .order('desc')
    .take(20);
  const venues = [last.id];
  for (const candidate of earlier) {
    if (candidate.night.startsAt !== visit.night.startsAt) continue;
    if (venues.length >= ROUTE_STOPS.max) break;
    const ledger = await ctx.db
      .query('communityLedger')
      .withIndex('visit', (q) => q.eq('visitId', candidate._id))
      .unique();
    // An ineligible stop breaks the chain: nothing before it can be joined.
    if (!ledger || !(await eligible(ctx, ledger, build))) break;
    // A retired venue ID counts as its current one; a venue the catalogue no
    // longer has breaks the chain, as it leaves the heatmap.
    const stop = await routeStop(ctx, candidate.venueId);
    if (!stop || stop.city !== last.city) break;
    if (stop.id === venues[0]) continue;
    if (venues.includes(stop.id)) break;
    venues.unshift(stop.id);
  }
  return { venues, city: last.city };
}
async function collectRoutes(
  ctx: MutationCtx,
  row: Doc<'communityLedger'>,
  build: Doc<'communityBuilds'>,
) {
  const { venues, city } = await routeEndingAt(ctx, row, build);
  // Routes are listed by city; a venue no city claims has no route.
  if (!city) return;
  for (let length = ROUTE_STOPS.min; length <= venues.length; length++) {
    const venueIds = venues.slice(-length);
    const routeKey = venueIds.join('>');
    const seen = await ctx.db
      .query('communityRouteContributors')
      .withIndex('pair', (q) =>
        q.eq('buildId', build._id).eq('routeKey', routeKey).eq('ownerId', row.ownerId),
      )
      .unique();
    if (seen) continue;
    await ctx.db.insert('communityRouteContributors', {
      buildId: build._id,
      routeKey,
      ownerId: row.ownerId,
    });
    const route = await ctx.db
      .query('communityRoutes')
      .withIndex('route', (q) => q.eq('buildId', build._id).eq('routeKey', routeKey))
      .unique();
    if (route) await ctx.db.patch(route._id, { contributors: route.contributors + 1 });
    else
      await ctx.db.insert('communityRoutes', {
        buildId: build._id,
        routeKey,
        venueIds,
        city,
        contributors: 1,
      });
  }
}
export async function startCommunityBuild(ctx: MutationCtx, now = Date.now()) {
  const from = collectionStart();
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
    await collectRoutes(ctx, row, build);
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
/** A route is public once this many people contributed it, as for venues. */
const POPULAR_ROUTE_CONTRIBUTORS = 5;
/** The published build within the current epoch, or null while nothing is public. */
async function publishedBuild(ctx: Pick<QueryCtx, 'db'>) {
  const state = await currentState(ctx),
    build = state?.publishedBuild ? await ctx.db.get(state.publishedBuild) : null;
  if (
    !sharingEnabled() ||
    !state ||
    !build ||
    build.epoch !== state.epoch ||
    build.state !== 'published'
  )
    return null;
  return build;
}
/** Which of these route keys are popular routes in the published build. */
export async function popularRouteKeys(ctx: Pick<QueryCtx, 'db'>, routeKeys: readonly string[]) {
  const build = await publishedBuild(ctx);
  const popular = new Set<string>();
  if (!build) return popular;
  for (const routeKey of new Set(routeKeys)) {
    const row = await ctx.db
      .query('communityRoutes')
      .withIndex('route', (q) => q.eq('buildId', build._id).eq('routeKey', routeKey))
      .unique();
    if (row && row.contributors >= POPULAR_ROUTE_CONTRIBUTORS) popular.add(routeKey);
  }
  return popular;
}
/** Routes reach the same five-contributor threshold and epoch fence as venues. */
export async function readPopularRoutes(ctx: Pick<QueryCtx, 'db'>, city: string) {
  if (!isCanonicalCityId(city)) return [];
  await assertRestoreAccess(ctx);
  const build = await publishedBuild(ctx);
  if (!build) return [];
  const rows = (
    await ctx.db
      .query('communityRoutes')
      .withIndex('city', (q) =>
        q.eq('buildId', build._id).eq('city', city).gte('contributors', POPULAR_ROUTE_CONTRIBUTORS),
      )
      .order('desc')
      .take(40)
  ).map((row) => ({ row, band: popularityBand(row.contributors)! }));
  // A shorter route inside a longer one of the same band repeats it.
  const inside = (short: string, long: string) =>
    short !== long && ('>' + long + '>').includes('>' + short + '>');
  const distinct = rows.filter(
    ({ row, band }) =>
      !rows.some(
        (other) => other.band.weight === band.weight && inside(row.routeKey, other.row.routeKey),
      ),
  );
  // Order by band only, so daily builds never reveal a count inside a band.
  distinct.sort(
    (a, b) => b.band.weight - a.band.weight || a.row.routeKey.localeCompare(b.row.routeKey),
  );
  const result = [];
  for (const { row, band } of distinct.slice(0, 10)) {
    const names = [];
    for (const venueId of row.venueIds)
      names.push((await venueById(ctx, venueId).catch(() => null))?.name ?? null);
    if (names.some((name) => name === null)) continue;
    result.push({
      routeKey: row.routeKey,
      venueIds: row.venueIds,
      venueNames: names as string[],
      label: band.label,
    });
  }
  return result;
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
        .take(50),
      routeContributors = await ctx.db
        .query('communityRouteContributors')
        .withIndex('build', (q) => q.eq('buildId', build._id))
        .take(100),
      routes = await ctx.db
        .query('communityRoutes')
        .withIndex('build', (q) => q.eq('buildId', build._id))
        .take(50);
    const rows = [...contributors, ...points, ...routeContributors, ...routes];
    for (const row of rows) await ctx.db.delete(row._id);
    if (!rows.length) await ctx.db.delete(build._id);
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
  // Readers of the published pages subscribe to this row: write only on change.
  const cleanupCursor = page.isDone ? null : page.continueCursor;
  if ((state.cleanupCursor ?? null) !== cleanupCursor)
    await ctx.db.patch(state._id, { cleanupCursor });
}
