import { appendPrivacyLedger } from './privacyLedger';
import { mergeNotificationPreferences } from './socialNotificationModel';
import { invalidateCommunity, setCommunityConsent } from './communityModel';
import { syncCheerInbox } from './eveningModel';
import { ConvexError, v } from 'convex/values';
import { makeFunctionReference } from 'convex/server';
import { query, internalMutation, internalAction } from './_generated/server';
import { ownerMutation as mutation } from './ownerMutation';
import type { MutationCtx, QueryCtx } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import { currentPerson } from './people';
import { components } from './_generated/api';
import { identityActor, identityDigest, moveGroupVault, rotatePersonGroups } from './identityModel';
import { findPerson, grantPersonAccess, maySelectPerson, personForSession } from './personIdentity';
import { blocked, socialPair } from './socialPolicy';
import { readPrivateSync, writePrivateSync } from './privateSync';
import { EventModel } from './eventModel';
import { refreshAchievements } from './achievementModel';
import { validatePrivateSync } from '../src/lib/private-sync-state';
import type { PrivateSyncState } from '../src/lib/private-sync-state';

const tickRef = makeFunctionReference<'action'>('identityMerge:tick');
type Actor = { userId: string; sessionId: string };
type Ctx = Pick<QueryCtx, 'db'>;
export const mergedOperation = async (source: string, operation: string) =>
  `merged_${(await identityDigest(`${source}:${operation}`)).slice(0, 48)}`;
async function rememberOperation(
  ctx: MutationCtx,
  source: Id<'people'>,
  target: Id<'people'>,
  operation: string,
  mapped: string,
) {
  const former = await ctx.db
    .query('identityOperationAliases')
    .withIndex('operation', (q) => q.eq('ownerId', source).eq('operationId', operation))
    .unique();
  const old = await ctx.db
    .query('identityOperationAliases')
    .withIndex('operation', (q) => q.eq('ownerId', target).eq('operationId', mapped))
    .unique();
  if (!old)
    await ctx.db.insert('identityOperationAliases', {
      ownerId: target,
      operationId: mapped,
      originalOperationId: former?.originalOperationId ?? operation,
      createdAt: Date.now(),
    });
}
async function selected(ctx: Ctx, actor: Actor) {
  const person = await findPerson(ctx, actor.userId, actor.sessionId);
  if (!person) throw new ConvexError('Your existing identity is required.');
  return person;
}
async function bounded(
  ctx: Ctx,
  table: any,
  index: string,
  field: string,
  owner: string,
  limit: number,
) {
  return (ctx.db.query(table) as any).withIndex(index, (q: any) => q.eq(field, owner)).take(limit);
}
function combinePlans(
  source: PrivateSyncState | null,
  target: PrivateSyncState | null,
  sourceId: string,
) {
  if (!source) return target;
  if (!target) return { ...source, audience: 'private' as const };
  const plan = [...target.plan];
  for (const item of source.plan) {
    const other = plan.find((row) => row.id === item.id);
    if (other && JSON.stringify(other) === JSON.stringify(item)) continue;
    plan.push(other ? { ...item, id: `merged_${sourceId}_${item.id}` } : item);
  }
  if (plan.length > 500)
    throw new ConvexError('Review the combined private plan before merging: it exceeds 500 stops.');
  return {
    ...target,
    favorites: [...new Set([...(target.favorites ?? []), ...(source.favorites ?? [])])].sort(),
    plan,
    audience: 'private' as const,
    settings: {
      ...target.settings,
      showRestrictedVenues:
        source.settings.showRestrictedVenues && target.settings.showRestrictedVenues,
    },
  };
}
export async function mergePreview(ctx: Ctx, actor: Actor, sourceId: Id<'people'>) {
  const target = await selected(ctx, actor),
    source = await ctx.db.get(sourceId);
  if (
    !source ||
    sourceId === target._id ||
    source.deletedAt !== undefined ||
    source.mergedInto ||
    target.mergedInto ||
    source.mergingAt !== undefined ||
    target.mergingAt !== undefined ||
    !(await maySelectPerson(ctx, actor.userId, sourceId))
  )
    throw new ConvexError('Select two separately authorized, available profiles.');
  const [sourceCloud, targetCloud] = await Promise.all([
    readPrivateSync(ctx, sourceId),
    readPrivateSync(ctx, target._id),
  ]);
  const combined = combinePlans(sourceCloud.data, targetCloud.data, sourceId);
  if (combined) await validatePrivateSync(combined);
  const calendarConnections = [
    ...(await bounded(ctx, 'calendarConnections', 'ownerProviderState', 'ownerId', sourceId, 51)),
    ...(await bounded(ctx, 'calendarConnections', 'ownerProviderState', 'ownerId', target._id, 51)),
  ];
  if (
    calendarConnections.length > 50 ||
    calendarConnections.filter((row) => row.state !== 'disconnected').length > 10
  )
    throw new ConvexError(
      'Review calendar connections before merging: at most ten active destinations can be retained.',
    );
  const groups = [
    ...(await bounded(ctx, 'personGroupLinks', 'person', 'personId', sourceId, 101)),
    ...(await bounded(ctx, 'personGroupLinks', 'person', 'personId', target._id, 101)),
  ];
  if (groups.length > 100)
    throw new ConvexError(
      'Review group memberships before merging: the combined profile exceeds 100 memberships.',
    );
  for (const link of groups)
    if (
      !(await ctx.db
        .query('personGroupVault')
        .withIndex('link', (q) => q.eq('linkId', link._id))
        .unique())
    )
      throw new ConvexError('Open each profile and save its group access before merging.');
  for (const owner of [sourceId, target._id]) {
    for (const phase of [
      'pending',
      'exchanging',
      'grant-stored',
      'creating-destination',
      'destination-ready',
    ] as const)
      if (
        await ctx.db
          .query('calendarConsents')
          .withIndex('ownerPhase', (q) => q.eq('ownerId', owner).eq('phase', phase))
          .first()
      )
        throw new ConvexError('Finish or cancel calendar authorization before merging.');
    for (const state of ['pending', 'blocked'] as const)
      if (
        (await ctx.db
          .query('calendarRevocations')
          .withIndex('ownerState', (q) => q.eq('ownerId', owner).eq('state', state))
          .first()) ||
        (await ctx.db
          .query('calendarConsents')
          .withIndex('ownerCleanup', (q) => q.eq('ownerId', owner).eq('cleanupState', state))
          .first())
      )
        throw new ConvexError('Calendar permission cleanup must finish before merging.');
  }
  const friendships = [
    ...(await bounded(ctx, 'friendships', 'left', 'left', sourceId, 501)),
    ...(await bounded(ctx, 'friendships', 'right', 'right', sourceId, 501)),
    ...(await bounded(ctx, 'friendships', 'left', 'left', target._id, 501)),
    ...(await bounded(ctx, 'friendships', 'right', 'right', target._id, 501)),
  ];
  const peers = new Set(
    friendships
      .filter((row) => row.state === 'accepted')
      .flatMap((row) => [row.left, row.right])
      .filter((id) => id !== sourceId && id !== target._id),
  );
  if (peers.size > 500)
    throw new ConvexError(
      'Review friendships before merging: the combined profile exceeds 500 friends.',
    );
  const visits = await bounded(ctx, 'visits', 'ownerTime', 'ownerId', sourceId, 1001);
  const hash = await identityDigest(
    JSON.stringify([
      source,
      target,
      sourceCloud.revision,
      targetCloud.revision,
      groups.map((row) => [row._id, row.personId]),
      friendships.map((row) => [row._id, row.state, row.updatedAt]),
    ]),
  );
  return {
    source: { id: sourceId, name: source.displayName },
    target: { id: target._id, name: target.displayName },
    hash,
    visits: Math.min(1000, visits.length),
    moreVisits: visits.length > 1000,
    friends: peers.size,
    memberships: groups.length,
    privateStops: combined?.plan.length ?? 0,
    sourceCloud,
    targetCloud,
  };
}
export async function startMerge(
  ctx: MutationCtx,
  actor: Actor,
  input: { sourceId: Id<'people'>; previewHash: string; operationId: string },
) {
  if (!/^[A-Za-z0-9_-]{16,120}$/.test(input.operationId))
    throw new ConvexError('Invalid merge operation.');
  const old = await ctx.db
    .query('identityMerges')
    .withIndex('operation', (q) =>
      q.eq('authUserId', actor.userId).eq('operationId', input.operationId),
    )
    .unique();
  if (old) {
    if (old.sourceId !== input.sourceId || old.previewHash !== input.previewHash)
      throw new ConvexError('Merge operation was already used.');
    return old._id;
  }
  const preview = await mergePreview(ctx, actor, input.sourceId);
  if (preview.hash !== input.previewHash)
    throw new ConvexError('The profiles changed. Review the merge again.');
  const source = (await ctx.db.get(input.sourceId))!,
    target = (await ctx.db.get(preview.target.id))!;
  // Rotate before locking; all writes remain in this transaction. No caller
  // loses its source when preflight or encryption fails.
  await rotatePersonGroups(ctx, source);
  await rotatePersonGroups(ctx, target);
  await appendPrivacyLedger(ctx, {
    kind: 'merge',
    ownerId: source._id,
    otherId: target._id,
    operationId: input.operationId,
    authUserId: actor.userId,
    sessionId: actor.sessionId,
  });
  await mergeNotificationPreferences(ctx, source._id, target._id);
  await invalidateCommunity(ctx);
  await setCommunityConsent(ctx, target._id, false, 'all-time-v1');
  const now = Date.now(),
    revision = Math.max(source.shareRevision, target.shareRevision) + 1;
  let hiddenUntil = now,
    ghost: 'off' | 'tonight' | 'indefinite' = 'off',
    until = 0,
    night: unknown;
  for (const person of [source, target]) {
    const policy = await ctx.db
      .query('socialPolicies')
      .withIndex('owner', (q) => q.eq('ownerId', person._id))
      .unique();
    for (const range of policy?.groupHiddenPeriods ?? [])
      hiddenUntil = Math.max(hiddenUntil, range.endsAt);
    if (policy?.ghost === 'indefinite') ghost = 'indefinite';
    else if (
      policy?.ghost === 'tonight' &&
      (policy.ghostUntil ?? 0) > now &&
      ghost !== 'indefinite'
    )
      ghost = 'tonight';
    if ((policy?.ghostUntil ?? 0) > until) {
      until = policy!.ghostUntil!;
      night = policy!.night;
    }
    await ctx.db.patch(person._id, {
      suspendedAt: source.suspendedAt ?? target.suspendedAt,
      mergingAt: now,
      privacyRevision: Math.max(source.privacyRevision, target.privacyRevision) + 1,
      shareRevision: revision,
      publicCutoff: revision,
      updatedAt: now,
    });
    for (const connection of await bounded(
      ctx,
      'calendarConnections',
      'ownerProviderState',
      'ownerId',
      person._id,
      51,
    ))
      await ctx.db.patch(connection._id, { generation: connection.generation + 1, updatedAt: now });
  }
  const id = await ctx.db.insert('identityMerges', {
    sourceId: source._id,
    targetId: target._id,
    authUserId: actor.userId,
    sessionId: actor.sessionId,
    operationId: input.operationId,
    previewHash: input.previewHash,
    privacy: {
      ghost,
      until,
      ...(night ? { night } : {}),
      hiddenUntil: ghost === 'indefinite' ? Number.MAX_SAFE_INTEGER : Math.max(hiddenUntil, until),
    },
    phase: 0,
    cursor: null,
    state: 'pending',
    attempts: 0,
    nextAt: now,
    createdAt: now,
    updatedAt: now,
  });
  await ctx.scheduler.runAfter(0, tickRef, { id });
  return id;
}
// Each ownership-moving batch removes its rows from the source index. Phases
// that retain their index key use a durable cursor instead. No full history scan
// or cross-component session deletion must fit inside one mutation.
const phases = [
  ['socialPushTokens', 'owner', 'ownerId', 'move'],
  ['socialNotificationPreferences', 'owner', 'ownerId', 'delete'],
  ['socialPushJobs', 'owner', 'ownerId', 'delete'],
  ['socialPushJobs', 'owner', 'ownerId', 'delete-target'],
  ['socialDevices', 'owner', 'ownerId', 'device'],
  ['socialDevices', 'owner', 'ownerId', 'device-target'],
  ['communityLedger', 'owner', 'ownerId', 'move'],
  ['communityConsent', 'owner', 'ownerId', 'delete'],
  ['communityContributors', 'owner', 'ownerId', 'delete'],
  ['visits', 'ownerTime', 'ownerId', 'visits'],
  ['visits', 'ownerTime', 'ownerId', 'privatize-target'],
  ['socialOperations', 'owner', 'ownerId', 'namespace'],
  ['identityOperationAliases', 'owner', 'ownerId', 'aliases'],
  ['personalPlaces', 'ownerLast', 'ownerId', 'delete'],
  ['personalPlaces', 'ownerLast', 'ownerId', 'delete-target'],
  ['visits', 'ownerTime', 'ownerId', 'rebuild-places'],
  ['personGroupLinks', 'person', 'personId', 'groups'],
  ['personBlocks', 'owner', 'ownerId', 'pair'],
  ['personBlocks', 'other', 'otherId', 'pair'],
  ['personMutes', 'pair', 'ownerId', 'pair'],
  ['personMutes', 'other', 'otherId', 'pair'],
  ['friendships', 'left', 'left', 'friends'],
  ['friendships', 'right', 'right', 'friends'],
  ['friendships', 'left', 'left', 'restrict-friends'],
  ['friendships', 'right', 'right', 'restrict-friends'],
  ['hiddenPeriods', 'ownerStart', 'ownerId', 'delete'],
  ['hiddenPeriods', 'ownerStart', 'ownerId', 'delete-target'],
  ['socialPresence', 'owner', 'ownerId', 'delete'],
  ['socialPresence', 'owner', 'ownerId', 'delete-target'],
  ['socialIntents', 'owner', 'ownerId', 'delete'],
  ['socialIntents', 'owner', 'ownerId', 'delete-target'],
  ['intentOperations', 'ownerCreated', 'ownerId', 'namespace'],
  ['privacyOperations', 'owner', 'ownerId', 'namespace'],
  ['friendInvites', 'owner', 'ownerId', 'invite'],
  ['personDisclosureCutoffs', 'owner', 'ownerId', 'cutoff'],
  ['personDisclosureCutoffs', 'viewer', 'viewerId', 'cutoff'],
  ['privateEvents', 'ownerCreated', 'ownerId', 'namespace'],
  ['eventMembers', 'person', 'personId', 'events'],
  ['eventInvites', 'owner', 'ownerId', 'invite'],
  ['eventGroupInvites', 'owner', 'ownerId', 'delete'],
  ['eventReminders', 'person', 'personId', 'delete'],
  ['socialExceptions', 'personEvent', 'personId', 'delete'],
  ['socialInbox', 'recipient', 'recipientId', 'inbox'],
  ['socialInbox', 'actor', 'actorId', 'inbox'],
  ['personReports', 'reporter', 'reporterId', 'namespace'],
  ['personReports', 'target', 'targetId', 'move'],
  ['personalDataRequests', 'owner', 'ownerId', 'namespace'],
  ['personAuthLinks', 'person', 'personId', 'move'],
  ['calendarConnections', 'ownerProviderState', 'ownerId', 'calendar'],
  ['calendarRevocations', 'ownerState', 'ownerId', 'calendar'],
  ['calendarConsents', 'owner', 'ownerId', 'move'],
  ['identityPairings', 'source', 'sourcePersonId', 'pairing'],
  ['identityPairings', 'target', 'targetPersonId', 'pairing'],
  // Merged visits become private, so neither identity keeps a friends share.
  ['eveningShares', 'owner', 'ownerId', 'delete'],
  ['eveningShares', 'owner', 'ownerId', 'delete-target'],
  // Public links end with the merge; the records themselves are rebuilt from
  // the merged visits in the last phase.
  ['achievementShares', 'owner', 'ownerId', 'delete'],
  ['achievementShares', 'owner', 'ownerId', 'delete-target'],
  ['achievements', 'owner', 'ownerId', 'delete'],
  ['achievements', 'owner', 'ownerId', 'delete-target'],
  ['communityRouteContributors', 'owner', 'ownerId', 'delete'],
  // Open evenings belong to tonight; neither identity keeps them through a merge.
  ['joinRequests', 'requester', 'requesterId', 'delete'],
  ['joinRequests', 'host', 'hostId', 'delete'],
  ['openEvenings', 'host', 'hostId', 'delete'],
  ['openEvenings', 'host', 'hostId', 'delete-target'],
  // Cheers belong to an evening's visibility, which a merge makes private.
  // Each removal also updates or removes the evening owner's Inbox entry.
  ['eveningCheers', 'ownerNight', 'ownerId', 'cheers'],
  ['eveningCheers', 'ownerNight', 'ownerId', 'cheers-target'],
  ['eveningCheers', 'cheerer', 'cheererId', 'cheers'],
  ['eveningCheers', 'cheerer', 'cheererId', 'cheers-target'],
  ['eveningCheerAlerts', 'ownerNight', 'ownerId', 'delete'],
  ['eveningCheerAlerts', 'ownerNight', 'ownerId', 'delete-target'],
  ['visits', 'ownerTime', 'ownerId', 'rebuild-achievements'],
] as const;
export async function advanceMerge(
  ctx: MutationCtx,
  job: Doc<'identityMerges'>,
  sessions?: {
    list: (
      user: string,
      cursor: string | null,
    ) => Promise<{ page: { _id: string }[]; isDone: boolean; continueCursor: string }>;
    revoke: (session: string) => Promise<void>;
  },
) {
  if (job.state !== 'pending') return;
  const source = job.sourceId,
    target = job.targetId,
    definition = phases[job.phase];
  const next = async () =>
    ctx.db.patch(job._id, {
      phase: job.phase + 1,
      cursor: null,
      attempts: 0,
      updatedAt: Date.now(),
      nextAt: Date.now(),
    });
  if (definition) {
    const [table, index, field, mode] = definition,
      cursorMode = [
        'privatize-target',
        'rebuild-places',
        'rebuild-achievements',
        'restrict-friends',
        'device-target',
      ].includes(mode);
    const owner = mode.endsWith('-target') || cursorMode ? target : source;
    const query = (ctx.db.query(table) as any).withIndex(index, (q: any) => q.eq(field, owner));
    const page = cursorMode
      ? await query.paginate({ numItems: 25, cursor: job.cursor })
      : { page: await query.take(25), isDone: false, continueCursor: '' };
    if (!page.page.length) {
      await next();
      return;
    }
    if (mode === 'rebuild-achievements') {
      // Oldest visits first, so the night records form the same progression.
      const nights = (page.page as Doc<'visits'>[]).map((visit) => visit.night.startsAt);
      await refreshAchievements(ctx, target, nights);
      if (page.isDone) await next();
      else await ctx.db.patch(job._id, { cursor: page.continueCursor });
      return;
    }
    for (const row of page.page as any[]) {
      if (mode === 'delete' || mode === 'delete-target') {
        await ctx.db.delete(row._id);
        continue;
      }
      if (mode === 'cheers' || mode === 'cheers-target') {
        await ctx.db.delete(row._id);
        await syncCheerInbox(ctx, row.ownerId, row.nightStartsAt);
        continue;
      }
      if (mode === 'device' || mode === 'device-target') {
        await ctx.db.patch(row._id, { ownerId: target, enabled: false });
        continue;
      }
      if (mode === 'privatize-target') {
        await ctx.db.patch(row._id, {
          audience: 'private',
          withdrawnAt: job.createdAt,
          endedAt: row.endedAt ?? job.createdAt,
        });
        continue;
      }
      if (mode === 'groups') {
        await moveGroupVault(ctx, row, target);
        continue;
      }
      if (mode === 'rebuild-places') {
        const old = await ctx.db
          .query('personalPlaces')
          .withIndex('ownerVenue', (q) => q.eq('ownerId', target).eq('venueId', row.venueId))
          .unique();
        if (old)
          await ctx.db.patch(old._id, {
            firstVisitAt: Math.min(old.firstVisitAt, row.occurredAt),
            lastVisitAt: Math.max(old.lastVisitAt, row.occurredAt),
            visits: old.visits + 1,
          });
        else
          await ctx.db.insert('personalPlaces', {
            ownerId: target,
            venueId: row.venueId,
            venueName: row.venueName,
            firstVisitAt: row.occurredAt,
            lastVisitAt: row.occurredAt,
            visits: 1,
          });
        continue;
      }
      if (mode === 'visits') {
        const same = await ctx.db
          .query('visits')
          .withIndex('operation', (q) => q.eq('ownerId', target).eq('operationId', row.operationId))
          .unique();
        const operation = await mergedOperation(source, row.operationId);
        await rememberOperation(ctx, source, target, row.operationId, operation);
        const oldOp = await ctx.db
          .query('socialOperations')
          .withIndex('operation', (q) => q.eq('ownerId', source).eq('operationId', row.operationId))
          .unique();
        if (same && same.venueId === row.venueId && same.occurredAt === row.occurredAt) {
          if (oldOp)
            await ctx.db.patch(oldOp._id, {
              ownerId: target,
              operationId: operation,
              visitId: same._id,
            });
          await ctx.db.delete(row._id);
        } else {
          await ctx.db.patch(row._id, {
            ownerId: target,
            operationId: operation,
            audience: 'private',
            withdrawnAt: job.createdAt,
            endedAt: row.endedAt ?? job.createdAt,
          });
          if (oldOp) await ctx.db.patch(oldOp._id, { ownerId: target, operationId: operation });
        }
        continue;
      }
      if (mode === 'pair') {
        const ownerId = row.ownerId === source ? target : row.ownerId,
          otherId = row.otherId === source ? target : row.otherId;
        const existing =
          ownerId === otherId
            ? null
            : await (ctx.db.query(table) as any)
                .withIndex('pair', (q: any) => q.eq('ownerId', ownerId).eq('otherId', otherId))
                .unique();
        if (ownerId === otherId || existing) await ctx.db.delete(row._id);
        else await ctx.db.patch(row._id, { ownerId, otherId });
        continue;
      }
      if (mode === 'friends') {
        const peer = (row.left === source ? row.right : row.left) as Id<'people'>;
        if (peer !== target) {
          const pair = socialPair(target, peer),
            existing = await ctx.db
              .query('friendships')
              .withIndex('pair', (q) => q.eq('pair', pair))
              .unique(),
            person = await ctx.db.get(peer),
            canonical = (await ctx.db.get(target))!;
          const removed =
            row.state === 'removed' ||
            existing?.state === 'removed' ||
            (await blocked(ctx, target, peer));
          const left = pair.split(':')[0] as Id<'people'>;
          const value = {
            pair,
            left,
            right: left === target ? peer : target,
            leftCutoff: left === target ? canonical.shareRevision : (person?.shareRevision ?? 0),
            rightCutoff: left === target ? (person?.shareRevision ?? 0) : canonical.shareRevision,
            state: removed ? ('removed' as const) : ('accepted' as const),
            acceptedAt: existing?.acceptedAt ?? Date.now(),
            updatedAt: Date.now(),
          };
          if (existing) await ctx.db.patch(existing._id, value);
          else await ctx.db.insert('friendships', value);
        }
        await ctx.db.delete(row._id);
        continue;
      }
      if (mode === 'restrict-friends') {
        const peer = row.left === target ? row.right : row.left;
        if (await blocked(ctx, target, peer))
          await ctx.db.patch(row._id, { state: 'removed', updatedAt: Date.now() });
        continue;
      }
      if (mode === 'cutoff') {
        const ownerId = (row.ownerId === source ? target : row.ownerId) as Id<'people'>,
          viewerId = (row.viewerId === source ? target : row.viewerId) as Id<'people'>;
        const existing = await ctx.db
          .query('personDisclosureCutoffs')
          .withIndex('pair', (q) => q.eq('ownerId', ownerId).eq('viewerId', viewerId))
          .unique();
        const shareRevision = Math.max(
          row.shareRevision,
          existing?.shareRevision ?? 0,
          (await ctx.db.get(ownerId))?.shareRevision ?? 0,
        );
        if (existing && existing._id !== row._id) {
          await ctx.db.patch(existing._id, { shareRevision });
          await ctx.db.delete(row._id);
        } else await ctx.db.patch(row._id, { ownerId, viewerId, shareRevision });
        continue;
      }
      if (mode === 'events') {
        const existing = await ctx.db
          .query('eventMembers')
          .withIndex('eventPerson', (q) => q.eq('eventId', row.eventId).eq('personId', target))
          .unique();
        if (existing) {
          await ctx.db.patch(existing._id, {
            response: 'none',
            audienceConsent: 0,
            placeSuggestion: undefined,
            suggestionRevision: (existing.suggestionRevision ?? 0) + 1,
            reminderMinutes: 0,
          });
          await ctx.db.delete(row._id);
        } else
          await ctx.db.patch(row._id, {
            personId: target,
            placeSuggestion: undefined,
            suggestionRevision: (row.suggestionRevision ?? 0) + 1,
            response: 'none',
            audienceConsent: 0,
            reminderMinutes: 0,
          });
        continue;
      }
      if (mode === 'aliases') {
        const mapped = await mergedOperation(source, row.operationId);
        const duplicate = await ctx.db
          .query('identityOperationAliases')
          .withIndex('operation', (q) => q.eq('ownerId', target).eq('operationId', mapped))
          .unique();
        if (duplicate) await ctx.db.delete(row._id);
        else await ctx.db.patch(row._id, { ownerId: target, operationId: mapped });
        continue;
      }
      const patch: any = { [field]: target };
      if (mode === 'namespace') {
        patch.operationId = await mergedOperation(source, row.operationId);
        if (table === 'socialOperations')
          await rememberOperation(ctx, source, target, row.operationId, patch.operationId);
      }
      if (mode === 'invite') patch.revokedAt = row.revokedAt ?? job.createdAt;
      if (mode === 'inbox') {
        // Invitations are bound to the original people and must be sent again after a merge.
        // A merge drops the source's cheers, so their entries go with them.
        if (row.groupInvite || row.kind === 'cheer') {
          await ctx.db.delete(row._id);
          continue;
        }
        if (row.recipientId === source) {
          patch.recipientId = target;
          patch.readAt = row.readAt ?? job.createdAt;
        }
        if (row.actorId === source) patch.actorId = target;
        patch.sourceKey = await mergedOperation(source, row.sourceKey);
      }
      if (mode === 'calendar') patch.credentialOwnerId = row.credentialOwnerId ?? row.ownerId;
      if (mode === 'pairing' && row.state !== 'completed') patch.state = 'cancelled';
      await ctx.db.patch(row._id, patch);
    }
    if (cursorMode) {
      if (page.isDone) await next();
      else await ctx.db.patch(job._id, { cursor: page.continueCursor });
    }
    return;
  }
  if (job.phase === phases.length) {
    const sourceCloud = await readPrivateSync(ctx, source),
      targetCloud = await readPrivateSync(ctx, target),
      data = combinePlans(sourceCloud.data, targetCloud.data, source);
    if (data)
      await writePrivateSync(ctx, target, `merge_private_${job._id}`, targetCloud.revision, data);
    const old = await ctx.db
      .query('socialPolicies')
      .withIndex('owner', (q) => q.eq('ownerId', target))
      .unique();
    const active = job.privacy.ghost === 'indefinite' || job.privacy.until > Date.now(),
      ghost = active ? job.privacy.ghost : 'off';
    const period = await ctx.db.insert('hiddenPeriods', {
      ownerId: target,
      startsAt: 0,
      endsAt: job.privacy.hiddenUntil,
    });
    const value = {
      ownerId: target,
      ghost,
      ...(ghost === 'tonight' ? { ghostUntil: job.privacy.until, night: job.privacy.night } : {}),
      ...(ghost !== 'off' ? { activePeriodId: period } : {}),
      groupHiddenPeriods: [{ startsAt: 0, endsAt: job.privacy.hiddenUntil }],
      lastRestrictionRevision: (await ctx.db.get(target))!.privacyRevision,
    };
    if (old) await ctx.db.replace(old._id, value);
    else await ctx.db.insert('socialPolicies', value);
    await next();
    return;
  }
  if (job.phase === phases.length + 1) {
    const binding = await ctx.db
        .query('personAuthBindings')
        .withIndex('person', (q) => q.eq('personId', source))
        .first(),
      access = binding
        ? null
        : await ctx.db
            .query('personAccess')
            .withIndex('person', (q) => q.eq('personId', source))
            .first();
    if (!binding && !access) {
      await next();
      return;
    }
    const userId = (binding ?? access)!.authUserId;
    const result = sessions
      ? await sessions.list(userId, job.cursor)
      : await ctx.runQuery(components.betterAuth.adapter.findMany, {
          model: 'session',
          where: [{ field: 'userId', value: userId }],
          paginationOpts: { numItems: 100, cursor: job.cursor },
        });
    for (const session of result.page)
      if (
        session._id !== job.sessionId &&
        (await personForSession(ctx, userId, session._id)) === source
      ) {
        if (sessions) await sessions.revoke(session._id);
        else
          await ctx.runMutation(components.betterAuth.adapter.deleteOne, {
            input: { model: 'session', where: [{ field: '_id', value: session._id }] },
          });
        const selected = await ctx.db
          .query('personSessions')
          .withIndex('session', (q) => q.eq('sessionId', session._id))
          .unique();
        if (selected) await ctx.db.delete(selected._id);
      }
    if (!result.isDone) {
      await ctx.db.patch(job._id, { cursor: result.continueCursor });
      return;
    }
    if (binding) await ctx.db.patch(binding._id, { personId: target });
    const former = await ctx.db
      .query('personAccess')
      .withIndex('userPerson', (q) => q.eq('authUserId', userId).eq('personId', source))
      .unique();
    if (former) await ctx.db.delete(former._id);
    if (!(await maySelectPerson(ctx, userId, target))) await grantPersonAccess(ctx, userId, target);
    await ctx.db.patch(job._id, { cursor: null });
    return;
  }
  if (job.phase === phases.length + 2) {
    for (const table of ['personCloudState', 'personCloudOperations', 'socialPolicies'] as const) {
      const rows = await bounded(
        ctx,
        table,
        'personCloudState' === table || 'personCloudOperations' === table ? 'person' : 'owner',
        'socialPolicies' === table ? 'ownerId' : 'personId',
        source,
        25,
      );
      for (const row of rows) await ctx.db.delete(row._id);
      if (rows.length) return;
    }
    await ctx.db.patch(source, {
      mergingAt: undefined,
      mergedInto: target,
      mergedAt: job.createdAt,
      displayName: '',
      updatedAt: Date.now(),
    });
    const person = (await ctx.db.get(target))!;
    await ctx.db.patch(target, {
      mergingAt: undefined,
      suspendedAt: (await ctx.db.get(source))?.suspendedAt ?? person.suspendedAt,
      visitRevision:
        Math.max(person.visitRevision ?? 0, (await ctx.db.get(source))?.visitRevision ?? 0) + 1,
      liveStatusRevision:
        Math.max(
          person.liveStatusRevision ?? 0,
          (await ctx.db.get(source))?.liveStatusRevision ?? 0,
        ) + 1,
      liveStatusAt: Date.now(),
      updatedAt: Date.now(),
    });
    await next();
    return;
  }
  if (job.phase === phases.length + 3) {
    const page = await ctx.db
      .query('eventMembers')
      .withIndex('person', (q) => q.eq('personId', target))
      .paginate({ numItems: 5, cursor: job.cursor });
    for (const member of page.page) {
      const event = await ctx.db.get(member.eventId);
      if (event) {
        await ctx.db.patch(event._id, { revision: event.revision + 1, updatedAt: Date.now() });
        await new EventModel(ctx, (await ctx.db.get(target))!).refreshCalendar(event._id);
      }
    }
    if (page.isDone)
      await ctx.db.patch(job._id, {
        state: 'complete',
        completedAt: Date.now(),
        updatedAt: Date.now(),
      });
    else await ctx.db.patch(job._id, { cursor: page.continueCursor });
    return;
  }
  throw Error('Merge phase needs reconciliation.');
}
export const preview = query({
  args: { sourceId: v.id('people') },
  handler: async (ctx, { sourceId }) => mergePreview(ctx, await identityActor(ctx), sourceId),
});
export const begin = mutation({
  args: {
    sourceId: v.id('people'),
    previewHash: v.string(),
    operationId: v.string(),
    confirm: v.literal(true),
  },
  handler: async (ctx, input) => startMerge(ctx, await identityActor(ctx), input),
});
export const status = query({
  args: { operationId: v.string() },
  handler: async (ctx, { operationId }) => {
    const actor = await identityActor(ctx),
      job = await ctx.db
        .query('identityMerges')
        .withIndex('operation', (q) =>
          q.eq('authUserId', actor.userId).eq('operationId', operationId),
        )
        .unique();
    return job
      ? {
          state: job.state,
          phase: job.phase,
          total: phases.length + 4,
          targetId: job.targetId,
          sourceId: job.sourceId,
          completedAt: job.completedAt ?? null,
        }
      : null;
  },
});
export const advance = internalMutation({
  args: { id: v.id('identityMerges') },
  handler: async (ctx, { id }) => {
    if (process.env.GAUTE_RESTORE_MODE === '1') return;
    const job = await ctx.db.get(id);
    if (!job || job.state !== 'pending' || job.nextAt > Date.now()) return;
    await advanceMerge(ctx, job);
    const next = await ctx.db.get(id);
    if (next?.state === 'pending')
      await ctx.scheduler.runAt(Math.max(Date.now(), next.nextAt), tickRef, { id });
  },
});
export const failed = internalMutation({
  args: { id: v.id('identityMerges') },
  handler: async (ctx, { id }) => {
    const job = await ctx.db.get(id);
    if (!job || job.state !== 'pending') return;
    const attempts = job.attempts + 1;
    await ctx.db.patch(id, {
      attempts,
      state: attempts >= 8 ? 'blocked' : 'pending',
      nextAt: Date.now() + Math.min(3_600_000, 1000 * 2 ** attempts),
      updatedAt: Date.now(),
    });
  },
});
export const tick = internalAction({
  args: { id: v.id('identityMerges') },
  handler: async (ctx, args) => {
    if (process.env.GAUTE_RESTORE_MODE === '1') return;
    try {
      await ctx.runMutation(makeFunctionReference<'mutation'>('identityMerge:advance'), args);
    } catch {
      await ctx.runMutation(makeFunctionReference<'mutation'>('identityMerge:failed'), args);
    }
  },
});
export const recover = internalMutation({
  args: {},
  handler: async (ctx) => {
    if (process.env.GAUTE_RESTORE_MODE === '1') return;
    for (const job of await ctx.db
      .query('identityMerges')
      .withIndex('due', (q) => q.eq('state', 'pending').lte('nextAt', Date.now()))
      .take(25))
      await ctx.scheduler.runAfter(0, tickRef, { id: job._id });
  },
});
export const retry = mutation({
  args: { operationId: v.string() },
  handler: async (ctx, { operationId }) => {
    const actor = await identityActor(ctx),
      job = await ctx.db
        .query('identityMerges')
        .withIndex('operation', (q) =>
          q.eq('authUserId', actor.userId).eq('operationId', operationId),
        )
        .unique();
    if (!job || job.state !== 'blocked') throw new ConvexError('Select your paused merge.');
    await ctx.db.patch(job._id, { state: 'pending', attempts: 0, nextAt: Date.now() });
    await ctx.scheduler.runAfter(0, tickRef, { id: job._id });
  },
});

export async function mergedOrigins(ctx: Ctx, targetId: Id<'people'>) {
  const result: { id: Id<'people'>; mergedAt: number }[] = [],
    queue = [targetId],
    seen = new Set<string>(queue);
  while (queue.length) {
    const parent = queue.shift()!;
    const rows = await ctx.db
      .query('people')
      .withIndex('mergedInto', (q) => q.eq('mergedInto', parent))
      .take(101);
    for (const row of rows) {
      if (seen.has(row._id) || result.length >= 100 || row.deletedAt !== undefined)
        throw new ConvexError('Merged identity history needs reconciliation.');
      seen.add(row._id);
      queue.push(row._id);
      result.push({ id: row._id, mergedAt: row.mergedAt ?? row.updatedAt });
    }
  }
  return result;
}
export async function mapMergedOperations(
  ctx: Ctx,
  targetId: Id<'people'>,
  sourceId: Id<'people'>,
  operations: string[],
) {
  if (operations.length > 200 || operations.some((id) => !id || id.length > 120))
    throw new ConvexError('Reconcile at most 200 original operations.');
  const path: Id<'people'>[] = [],
    seen = new Set<string>();
  let id = sourceId;
  while (id !== targetId) {
    const person = await ctx.db.get(id);
    if (!person?.mergedInto || person.deletedAt !== undefined || seen.has(id) || path.length >= 32)
      throw new ConvexError('Merged identity access unavailable.');
    seen.add(id);
    path.push(id);
    id = person.mergedInto;
  }
  return Promise.all(
    operations.map(async (operationId) => {
      let mapped = operationId;
      for (const owner of path) mapped = await mergedOperation(owner, mapped);
      const done = await ctx.db
        .query('socialOperations')
        .withIndex('operation', (q) => q.eq('ownerId', targetId).eq('operationId', mapped))
        .unique();
      const visit = done?.visitId ? await ctx.db.get(done.visitId) : null;
      return {
        operationId,
        namespace: mapped,
        mapped: visit?.operationId ?? mapped,
        applied: Boolean(done?.visitId),
        visit: visit
          ? {
              id: visit._id,
              operationId: visit.operationId,
              venueId: visit.venueId,
              venueName: visit.venueName,
              occurredAt: visit.occurredAt,
              timeZone: visit.night.timeZone,
              audience: visit.audience,
              endedAt: visit.endedAt ?? null,
            }
          : null,
        removed: done?.state === 'deleted' || Boolean(done?.visitId && !visit),
      };
    }),
  );
}
export const origins = query({
  args: {},
  handler: async (ctx) => {
    const person = await currentPerson(ctx);
    return { origins: await mergedOrigins(ctx, person._id), revision: person.visitRevision ?? 0 };
  },
});
export const mapOperations = query({
  args: { sourceId: v.id('people'), operations: v.array(v.string()) },
  handler: async (ctx, { sourceId, operations }) =>
    mapMergedOperations(ctx, (await currentPerson(ctx))._id, sourceId, operations),
});
