import { appendPrivacyLedger } from './privacyLedger';
import { invalidateCommunity } from './communityModel';
import { v, ConvexError } from 'convex/values';
import { makeFunctionReference } from 'convex/server';
import { mutation, query, internalMutation, internalAction } from './_generated/server';
import type { MutationCtx } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import { authComponent, assertNotRestoring } from './auth';
import { components } from './_generated/api';
import { SharedQueue } from './model';
import { EventModel } from './eventModel';
import { CalendarSync } from './calendarSync';
import { failConsent } from './calendarConsent';
import { personForSession } from './personIdentity';

const tickRef = makeFunctionReference<'action'>('personalDeletion:tick');
const CLEANUP_HORIZON = 7 * 86_400_000;
function token() {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}
export const begin = mutation({
  args: {
    operationId: v.string(),
    confirm: v.literal(true),
    expectedPersonId: v.optional(v.id('people')),
  },
  handler: async (ctx, { operationId, expectedPersonId }) => {
    assertNotRestoring();
    if (!/^[A-Za-z0-9_-]{16,120}$/.test(operationId))
      throw new ConvexError('Invalid deletion request.');
    const user = await authComponent.getAuthUser(ctx);
    const identity = await ctx.auth.getUserIdentity();
    const personId = await personForSession(
      ctx,
      user._id,
      typeof identity?.sessionId === 'string' ? identity.sessionId : undefined,
    );
    if (!personId) throw new ConvexError('Your authenticated identity is required.');
    if (expectedPersonId !== undefined && expectedPersonId !== personId)
      throw new ConvexError('Identity changed. Reconnect explicitly.');
    return beginPersonDeletion(ctx, personId, operationId);
  },
});
export async function beginPersonDeletion(
  ctx: MutationCtx,
  personId: Id<'people'>,
  operationId: string,
  restoring = false,
) {
  const old = await ctx.db
    .query('personDeletions')
    .withIndex('person', (q) => q.eq('personId', personId))
    .unique();
  if (old) {
    if (old.operationId !== operationId)
      throw new ConvexError('Deletion has already started. Use its saved receipt.');
    return { receipt: old.receipt };
  }
  const person = await ctx.db.get(personId);
  if (person?.mergingAt !== undefined)
    throw new ConvexError('Finish the identity merge before deleting this profile.');
  if (!person || (person.deletedAt !== undefined && !restoring))
    throw new ConvexError('Identity unavailable.');
  await appendPrivacyLedger(ctx, { kind: 'delete', ownerId: person._id, operationId });
  await invalidateCommunity(ctx);
  const now = Date.now(),
    receipt = token();
  // A tombstone immediately rejects all person APIs, new invitations, provider
  // installation and linked legacy capabilities, before the bounded worker.
  await ctx.db.patch(person._id, {
    deletedAt: now,
    displayName: '',
    privacyRevision: person.privacyRevision + 1,
    updatedAt: now,
  });
  const id = await ctx.db.insert('personDeletions', {
    personId: person._id,
    operationId,
    receipt,
    state: 'pending',
    phase: 'events',
    cursor: null,
    collection: 0,
    createdAt: now,
    updatedAt: now,
    nextAt: now,
    attempts: 0,
  });
  await ctx.scheduler.runAfter(0, tickRef, { id });
  return { receipt };
}
export const status = query({
  args: { receipt: v.string() },
  handler: async (ctx, { receipt }) => {
    if (!/^[A-Za-z0-9_-]{43}$/.test(receipt))
      throw new ConvexError('Deletion receipt unavailable.');
    const job = await ctx.db
      .query('personDeletions')
      .withIndex('receipt', (q) => q.eq('receipt', receipt))
      .unique();
    if (!job) throw new ConvexError('Deletion receipt unavailable.');
    // This receipt grants only minimal deletion progress, never identity access,
    // records, cancellation, a new session, or further deletion authority.
    return {
      state: job.state,
      phase: job.phase,
      requestedAt: job.createdAt,
      completedAt: job.completedAt ?? null,
      problem: job.problem ?? null,
    };
  },
});
function privateCollections(ctx: MutationCtx, owner: Id<'people'>) {
  return [
    () => ctx.db.query('eventGroupInvites').withIndex('owner', (q) => q.eq('ownerId', owner)),
    () => ctx.db.query('socialPushTokens').withIndex('owner', (q) => q.eq('ownerId', owner)),
    () => ctx.db.query('socialPushJobs').withIndex('owner', (q) => q.eq('ownerId', owner)),
    () => ctx.db.query('socialDevices').withIndex('owner', (q) => q.eq('ownerId', owner)),
    () =>
      ctx.db
        .query('socialNotificationPreferences')
        .withIndex('owner', (q) => q.eq('ownerId', owner)),
    () => ctx.db.query('communityConsent').withIndex('owner', (q) => q.eq('ownerId', owner)),
    () => ctx.db.query('communityLedger').withIndex('owner', (q) => q.eq('ownerId', owner)),
    () => ctx.db.query('communityContributors').withIndex('owner', (q) => q.eq('ownerId', owner)),
    () =>
      ctx.db.query('identityOperationAliases').withIndex('owner', (q) => q.eq('ownerId', owner)),
    () => ctx.db.query('identityMerges').withIndex('source', (q) => q.eq('sourceId', owner)),
    () => ctx.db.query('identityMerges').withIndex('target', (q) => q.eq('targetId', owner)),
    () => ctx.db.query('personAccess').withIndex('person', (q) => q.eq('personId', owner)),
    () => ctx.db.query('personSessions').withIndex('person', (q) => q.eq('personId', owner)),
    () => ctx.db.query('personGroupVault').withIndex('person', (q) => q.eq('personId', owner)),
    () => ctx.db.query('personCloudState').withIndex('person', (q) => q.eq('personId', owner)),
    () => ctx.db.query('personCloudOperations').withIndex('person', (q) => q.eq('personId', owner)),
    () =>
      ctx.db.query('identityPairings').withIndex('source', (q) => q.eq('sourcePersonId', owner)),
    () =>
      ctx.db.query('identityPairings').withIndex('target', (q) => q.eq('targetPersonId', owner)),
    () => ctx.db.query('personalDataRequests').withIndex('owner', (q) => q.eq('ownerId', owner)),
    () => ctx.db.query('visits').withIndex('ownerTime', (q) => q.eq('ownerId', owner)),
    () => ctx.db.query('socialOperations').withIndex('owner', (q) => q.eq('ownerId', owner)),
    () => ctx.db.query('personalPlaces').withIndex('ownerLast', (q) => q.eq('ownerId', owner)),
    () => ctx.db.query('socialPresence').withIndex('owner', (q) => q.eq('ownerId', owner)),
    () => ctx.db.query('socialIntents').withIndex('owner', (q) => q.eq('ownerId', owner)),
    () => ctx.db.query('intentOperations').withIndex('ownerCreated', (q) => q.eq('ownerId', owner)),
    () => ctx.db.query('privacyOperations').withIndex('owner', (q) => q.eq('ownerId', owner)),
    () => ctx.db.query('hiddenPeriods').withIndex('ownerStart', (q) => q.eq('ownerId', owner)),
    () => ctx.db.query('socialPolicies').withIndex('owner', (q) => q.eq('ownerId', owner)),
    () => ctx.db.query('friendInvites').withIndex('owner', (q) => q.eq('ownerId', owner)),
    () => ctx.db.query('friendships').withIndex('left', (q) => q.eq('left', owner)),
    () => ctx.db.query('friendships').withIndex('right', (q) => q.eq('right', owner)),
    () => ctx.db.query('personBlocks').withIndex('owner', (q) => q.eq('ownerId', owner)),
    () => ctx.db.query('personBlocks').withIndex('other', (q) => q.eq('otherId', owner)),
    () => ctx.db.query('personMutes').withIndex('pair', (q) => q.eq('ownerId', owner)),
    () => ctx.db.query('personMutes').withIndex('other', (q) => q.eq('otherId', owner)),
    () => ctx.db.query('personDisclosureCutoffs').withIndex('owner', (q) => q.eq('ownerId', owner)),
    () =>
      ctx.db.query('personDisclosureCutoffs').withIndex('viewer', (q) => q.eq('viewerId', owner)),
    () => ctx.db.query('socialInbox').withIndex('recipient', (q) => q.eq('recipientId', owner)),
    () => ctx.db.query('socialInbox').withIndex('actor', (q) => q.eq('actorId', owner)),
    () => ctx.db.query('eventInvites').withIndex('owner', (q) => q.eq('ownerId', owner)),
    () => ctx.db.query('eventReminders').withIndex('person', (q) => q.eq('personId', owner)),
    () => ctx.db.query('socialExceptions').withIndex('personEvent', (q) => q.eq('personId', owner)),
    () => ctx.db.query('personAuthLinks').withIndex('person', (q) => q.eq('personId', owner)),
    () => ctx.db.query('eveningShares').withIndex('owner', (q) => q.eq('ownerId', owner)),
    () => ctx.db.query('achievementShares').withIndex('owner', (q) => q.eq('ownerId', owner)),
    () => ctx.db.query('achievements').withIndex('owner', (q) => q.eq('ownerId', owner)),
    () =>
      ctx.db.query('communityRouteContributors').withIndex('owner', (q) => q.eq('ownerId', owner)),
    () => ctx.db.query('joinRequests').withIndex('requester', (q) => q.eq('requesterId', owner)),
    () => ctx.db.query('joinRequests').withIndex('host', (q) => q.eq('hostId', owner)),
    () => ctx.db.query('openEvenings').withIndex('host', (q) => q.eq('hostId', owner)),
    () => ctx.db.query('eveningCheers').withIndex('ownerNight', (q) => q.eq('ownerId', owner)),
    () => ctx.db.query('eveningCheers').withIndex('cheerer', (q) => q.eq('cheererId', owner)),
    () => ctx.db.query('eveningCheerAlerts').withIndex('ownerNight', (q) => q.eq('ownerId', owner)),
  ];
}
async function connections(ctx: MutationCtx, owner: Id<'people'>) {
  const rows = await ctx.db
    .query('calendarConnections')
    .withIndex('ownerProviderState', (q) => q.eq('ownerId', owner))
    .take(51);
  if (rows.length > 50) throw Error('Calendar reconciliation required.');
  return rows;
}
export async function advanceDeletion(
  ctx: MutationCtx,
  job: Doc<'personDeletions'>,
  eraseAuth: (authUserId: string) => Promise<boolean>,
) {
  if (job.state !== 'pending') return;
  const owner = job.personId,
    now = Date.now();
  const next = async (phase: string, extra: Partial<Doc<'personDeletions'>> = {}) => {
    await ctx.db.patch(job._id, {
      phase,
      cursor: null,
      collection: 0,
      attempts: 0,
      updatedAt: now,
      nextAt: now,
      ...extra,
    });
  };
  if (job.phase === 'events') {
    const page = await ctx.db
      .query('privateEvents')
      .withIndex('ownerCreated', (q) => q.eq('ownerId', owner))
      .paginate({ numItems: 2, cursor: job.cursor });
    for (const event of page.page) {
      await ctx.db.patch(event._id, {
        state: 'cancelled',
        title: 'Cancelled event',
        note: '',
        place: undefined,
        venueId: undefined,
        revision: event.revision + 1,
        updatedAt: now,
      });
      const members = await ctx.db
        .query('eventMembers')
        .withIndex('event', (q) => q.eq('eventId', event._id))
        .take(51);
      if (members.length > 50) throw Error('Event reconciliation required.');
      for (const member of members) {
        const person = await ctx.db.get(member.personId);
        if (person) await new EventModel(ctx, person).refreshCalendar(event._id);
      }
    }
    if (page.isDone) await next('event-memberships');
    else await ctx.db.patch(job._id, { cursor: page.continueCursor });
  } else if (job.phase === 'event-memberships') {
    const rows = await ctx.db
      .query('eventMembers')
      .withIndex('person', (q) => q.eq('personId', owner))
      .take(5);
    for (const member of rows) {
      const event = await ctx.db.get(member.eventId),
        person = await ctx.db.get(owner);
      if (event) await ctx.db.patch(event._id, { revision: event.revision + 1, updatedAt: now });
      await ctx.db.patch(member._id, {
        state: 'left',
        response: 'none',
        audienceConsent: 0,
        reminderMinutes: 0,
      });
      if (event && person) await new EventModel(ctx, person).refreshCalendar(event._id);
      await ctx.db.delete(member._id);
    }
    if (!rows.length) await next('groups');
  } else if (job.phase === 'groups') {
    const link = await ctx.db
      .query('personGroupLinks')
      .withIndex('person', (q) => q.eq('personId', owner))
      .first();
    if (link) await new SharedQueue(ctx).erasePersonGroup(link._id, owner);
    else await next('auth');
  } else if (job.phase === 'auth') {
    const binding = await ctx.db
      .query('personAuthBindings')
      .withIndex('person', (q) => q.eq('personId', owner))
      .first();
    const access = binding
      ? null
      : await ctx.db
          .query('personAccess')
          .withIndex('person', (q) => q.eq('personId', owner))
          .first();
    if (!binding && !access) await next('private-data');
    else if (await eraseAuth((binding ?? access)!.authUserId)) {
      // The auth callback may move a default binding to another surviving profile.
      if (binding && (await ctx.db.get(binding._id))?.personId === owner)
        await ctx.db.delete(binding._id);
      if (access) await ctx.db.delete(access._id);
    }
  } else if (job.phase === 'private-data') {
    const collection = privateCollections(ctx, owner)[job.collection];
    if (!collection) await next('calendar-drain');
    else {
      const rows = await collection().take(50);
      for (const row of rows) await ctx.db.delete(row._id);
      if (!rows.length) await ctx.db.patch(job._id, { collection: job.collection + 1 });
    }
  } else if (job.phase === 'calendar-drain') {
    const connection = (await connections(ctx, owner)).find(
      (row) => row.deletionPreparedAt === undefined,
    );
    if (!connection) await next('calendar-wait');
    else {
      const page = await ctx.db
        .query('calendarEntries')
        .withIndex('connection', (q) => q.eq('connectionId', connection._id))
        .paginate({ numItems: 50, cursor: job.cursor });
      const canRemove = connection.state !== 'disconnected' && Boolean(connection.credential);
      if (page.page.length && canRemove && connection.state !== 'connected')
        await ctx.db.patch(connection._id, { state: 'connected' });
      for (const entry of page.page) {
        await ctx.db.patch(entry._id, {
          desired: null,
          revision: entry.revision + 1,
          state: canRemove ? 'pending' : 'blocked',
          lastError: canRemove ? undefined : 'reconnect',
          attempts: 0,
          nextAttemptAt: now,
          retireAt: now + CLEANUP_HORIZON,
          reconcileAt: now,
        });
        if (canRemove)
          await ctx.scheduler.runAfter(
            0,
            makeFunctionReference<'action'>('calendarDelivery:deliver'),
            { id: entry._id },
          );
      }
      if (page.page.length && job.externalStartedAt === undefined)
        await ctx.db.patch(job._id, { externalStartedAt: now });
      if (page.isDone) {
        await ctx.db.patch(connection._id, { deletionPreparedAt: now });
        await ctx.db.patch(job._id, { cursor: null });
      } else await ctx.db.patch(job._id, { cursor: page.continueCursor });
    }
  } else if (job.phase === 'calendar-wait') {
    for (const connection of await connections(ctx, owner)) {
      for (const state of ['pending', 'blocked'] as const) {
        const remaining = await ctx.db
          .query('calendarEntries')
          .withIndex('connectionState', (q) =>
            q.eq('connectionId', connection._id).eq('state', state),
          )
          .first();
        if (remaining) {
          if (state === 'blocked' || connection.state === 'needsReconnect')
            throw Error('Provider cleanup needs operator help.');
          await ctx.db.patch(job._id, { nextAt: now + 60_000 });
          return;
        }
      }
    }
    if (job.externalStartedAt !== undefined && now < job.externalStartedAt + CLEANUP_HORIZON) {
      await ctx.db.patch(job._id, {
        nextAt: Math.min(now + 3_600_000, job.externalStartedAt + CLEANUP_HORIZON),
      });
      return;
    }
    await next('calendar-revoke');
  } else if (job.phase === 'calendar-revoke') {
    for (const connection of await connections(ctx, owner)) {
      if (connection.state === 'disconnected') continue;
      const id = await ctx.db.insert('calendarRevocations', {
        connectionId: connection._id,
        generation: connection.generation,
        ownerId: owner,
        calendarId: connection.calendarId,
        credentialOwnerId: connection.credentialOwnerId ?? connection.ownerId,
        ...(connection.credential ? { credential: connection.credential } : {}),
        state: connection.credential ? 'pending' : 'done',
        attempts: 0,
        nextAttemptAt: now,
      });
      await new CalendarSync(ctx).disconnect(owner, connection._id);
      await ctx.db.patch(connection._id, { disconnectPolicy: 'remove' });
      if (connection.credential)
        await ctx.scheduler.runAfter(0, makeFunctionReference<'action'>('calendarAuth:revoke'), {
          id,
        });
    }
    // Only after draining and fencing all writers may failed setup grants be
    // revoked. A reconnect setup never authorizes deleting an existing calendar.
    const page = await ctx.db
      .query('calendarConsents')
      .withIndex('owner', (q) => q.eq('ownerId', owner))
      .paginate({ numItems: 20, cursor: job.cursor });
    for (const row of page.page)
      if (row.phase !== 'connected') await failConsent(ctx, row, 'cancelled');
    if (page.isDone) await next('calendar-confirm');
    else await ctx.db.patch(job._id, { cursor: page.continueCursor });
  } else if (job.phase === 'calendar-confirm') {
    for (const state of ['pending', 'blocked'] as const) {
      if (
        (await ctx.db
          .query('calendarRevocations')
          .withIndex('ownerState', (q) => q.eq('ownerId', owner).eq('state', state))
          .first()) ||
        (await ctx.db
          .query('calendarConsents')
          .withIndex('ownerCleanup', (q) => q.eq('ownerId', owner).eq('cleanupState', state))
          .first())
      ) {
        if (state === 'blocked') throw Error('Provider permission cleanup needs operator help.');
        await ctx.db.patch(job._id, { nextAt: now + 60_000 });
        return;
      }
    }
    await next('calendar-records');
  } else if (job.phase === 'calendar-records') {
    const connection = (await connections(ctx, owner))[0];
    if (connection) {
      const entries = await ctx.db
        .query('calendarEntries')
        .withIndex('connection', (q) => q.eq('connectionId', connection._id))
        .take(50);
      for (const entry of entries) {
        const source = await ctx.db
          .query('calendarSources')
          .withIndex('entry', (q) => q.eq('currentEntry', entry._id))
          .unique();
        if (source) await ctx.db.delete(source._id);
        await ctx.db.delete(entry._id);
      }
      if (!entries.length) {
        const sources = await ctx.db
          .query('calendarSources')
          .withIndex('source', (q) => q.eq('connectionId', connection._id))
          .take(50);
        for (const source of sources) await ctx.db.delete(source._id);
        if (!sources.length) await ctx.db.delete(connection._id);
      }
    } else {
      const consents = await ctx.db
        .query('calendarConsents')
        .withIndex('owner', (q) => q.eq('ownerId', owner))
        .take(50);
      const revocations = await ctx.db
        .query('calendarRevocations')
        .withIndex('ownerState', (q) => q.eq('ownerId', owner))
        .take(50);
      for (const row of [...consents, ...revocations]) await ctx.db.delete(row._id);
      if (!consents.length && !revocations.length) {
        await ctx.db.patch(job._id, {
          state: 'complete',
          phase: 'complete',
          completedAt: now,
          updatedAt: now,
        });
      }
    }
  } else throw Error('Deletion phase needs reconciliation.');
}
export async function runDeletionStep(ctx: MutationCtx, job: Doc<'personDeletions'>) {
  await advanceDeletion(ctx, job, async (authUserId) => {
    // Delete only sessions that resolve to this owner. Other deliberately
    // retained profiles and their already selected devices must survive.
    const bindings = await ctx.db
      .query('personAuthBindings')
      .withIndex('authUser', (q) => q.eq('authUserId', authUserId))
      .collect();
    const access = await ctx.db
      .query('personAccess')
      .withIndex('user', (q) => q.eq('authUserId', authUserId))
      .take(11);
    const alternatives = [...new Set([...bindings, ...access].map((row) => row.personId))].filter(
      (id) => id !== job.personId,
    );
    let replacement: Id<'people'> | undefined;
    for (const id of alternatives) {
      const person = await ctx.db.get(id);
      if (person && person.deletedAt === undefined) {
        replacement = id;
        break;
      }
    }
    if (replacement) {
      const page = await ctx.runQuery(components.betterAuth.adapter.findMany, {
        model: 'session',
        where: [{ field: 'userId', value: authUserId }],
        paginationOpts: { numItems: 100, cursor: null },
      });
      // A user may have old component sessions predating device selection.
      // Resolve all of them before changing the default; paginate durably.
      const cursorKey = `auth-sessions:${authUserId}:`;
      const cursor = job.cursor?.startsWith(cursorKey)
        ? job.cursor.slice(cursorKey.length) || null
        : null;
      const sessions = cursor
        ? await ctx.runQuery(components.betterAuth.adapter.findMany, {
            model: 'session',
            where: [{ field: 'userId', value: authUserId }],
            paginationOpts: { numItems: 100, cursor },
          })
        : page;
      for (const session of sessions.page)
        if ((await personForSession(ctx, authUserId, session._id)) === job.personId) {
          await ctx.runMutation(components.betterAuth.adapter.deleteOne, {
            input: { model: 'session', where: [{ field: '_id', value: session._id }] },
          });
          const selection = await ctx.db
            .query('personSessions')
            .withIndex('session', (q) => q.eq('sessionId', session._id))
            .unique();
          if (selection) await ctx.db.delete(selection._id);
        }
      if (!sessions.isDone) {
        await ctx.db.patch(job._id, { cursor: cursorKey + sessions.continueCursor });
        return false;
      }
      for (const binding of bindings)
        if (binding.personId === job.personId)
          await ctx.db.patch(binding._id, { personId: replacement });
      for (const row of access) if (row.personId === job.personId) await ctx.db.delete(row._id);
      await ctx.db.patch(job._id, { cursor: null });
      return true;
    }
    // Repeated bounded batches, never copying or exporting provider tokens.
    for (const model of ['session', 'account'] as const) {
      const result = await ctx.runMutation(components.betterAuth.adapter.deleteMany, {
        input: { model, where: [{ field: 'userId', value: authUserId }] },
        paginationOpts: { numItems: 50, cursor: null },
      });
      if (result.count) return false;
    }
    await ctx.runMutation(components.betterAuth.adapter.deleteOne, {
      input: { model: 'user', where: [{ field: '_id', value: authUserId }] },
    });
    return true;
  });
}
export const advance = internalMutation({
  args: { id: v.id('personDeletions') },
  handler: async (ctx, { id }) => {
    if (process.env.GAUTE_RESTORE_MODE === '1') return;
    const job = await ctx.db.get(id);
    if (!job || job.state !== 'pending' || job.nextAt > Date.now()) return;
    await runDeletionStep(ctx, job);
    const next = await ctx.db.get(id);
    if (next?.state === 'pending')
      await ctx.scheduler.runAt(Math.max(Date.now(), next.nextAt), tickRef, { id });
  },
});
export const failed = internalMutation({
  args: { id: v.id('personDeletions') },
  handler: async (ctx, { id }) => {
    const job = await ctx.db.get(id);
    if (!job || job.state !== 'pending') return;
    const attempts = job.attempts + 1;
    await ctx.db.patch(id, {
      attempts,
      state: attempts >= 8 ? 'blocked' : 'pending',
      problem:
        attempts >= 8
          ? 'Cleanup needs operator help. Your identity is already disabled.'
          : undefined,
      nextAt: Date.now() + Math.min(3_600_000, 1000 * 2 ** attempts),
      updatedAt: Date.now(),
    });
  },
});
export const tick = internalAction({
  args: { id: v.id('personDeletions') },
  handler: async (ctx, args) => {
    if (process.env.GAUTE_RESTORE_MODE === '1') return;
    try {
      await ctx.runMutation(makeFunctionReference<'mutation'>('personalDeletion:advance'), args);
    } catch {
      await ctx.runMutation(makeFunctionReference<'mutation'>('personalDeletion:failed'), args);
    }
  },
});
export const recover = internalMutation({
  args: {},
  handler: async (ctx) => {
    if (process.env.GAUTE_RESTORE_MODE === '1') return;
    for (const job of await ctx.db
      .query('personDeletions')
      .withIndex('due', (q) => q.eq('state', 'pending').lte('nextAt', Date.now()))
      .take(25))
      await ctx.scheduler.runAfter(0, tickRef, { id: job._id });
  },
});
export const retry = internalMutation({
  args: { id: v.id('personDeletions') },
  handler: async (ctx, { id }) => {
    const job = await ctx.db.get(id);
    if (!job || job.state !== 'blocked') throw Error('Blocked deletion required.');
    await ctx.db.patch(id, {
      state: 'pending',
      attempts: 0,
      problem: undefined,
      nextAt: Date.now(),
    });
    await ctx.scheduler.runAfter(0, tickRef, { id });
  },
});
