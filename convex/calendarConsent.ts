import { appendPrivacyLedger } from './privacyLedger';
import { v, ConvexError } from 'convex/values';
import { makeFunctionReference } from 'convex/server';
import { query, internalQuery, internalMutation } from './_generated/server';
import { personForSession } from './personIdentity';
import { currentPerson } from './people';
import { authComponent } from './auth';
import { components } from './_generated/api';
import type { MutationCtx, QueryCtx } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import { CalendarSync, calendarSyncEnabled } from './calendarSync';
import { EventModel } from './eventModel';

function unavailable(): never {
  throw new ConvexError('Calendar authorization is unavailable.');
}
async function active(ctx: MutationCtx | QueryCtx, consent: Doc<'calendarConsents'>) {
  const person = await ctx.db.get(consent.ownerId);
  if (
    !person ||
    person.deletedAt !== undefined ||
    person.mergingAt !== undefined ||
    consent.expiresAt <= Date.now()
  )
    return false;
  if ((await personForSession(ctx, consent.authUserId, consent.sessionId)) !== consent.ownerId)
    return false;
  const session = await ctx.runQuery(components.betterAuth.adapter.findOne, {
    model: 'session',
    where: [
      { field: '_id', value: consent.sessionId },
      { field: 'userId', value: consent.authUserId },
      { field: 'expiresAt', operator: 'gt', value: Date.now() },
    ],
  });
  return Boolean(session);
}
async function pendingRevocation(ctx: MutationCtx | QueryCtx, ownerId: string) {
  for (const state of ['pending', 'blocked'] as const) {
    const job = await ctx.db
      .query('calendarRevocations')
      .withIndex('ownerState', (q) => q.eq('ownerId', ownerId).eq('state', state))
      .first();
    if (job) return job;
  }
  return null;
}
async function pendingSetupCleanup(ctx: MutationCtx | QueryCtx, ownerId: Id<'people'>) {
  for (const state of ['pending', 'blocked'] as const) {
    const row = await ctx.db
      .query('calendarConsents')
      .withIndex('ownerCleanup', (q) => q.eq('ownerId', ownerId).eq('cleanupState', state))
      .first();
    if (row) return row;
  }
  return null;
}
export async function failConsent(
  ctx: MutationCtx,
  row: Doc<'calendarConsents'>,
  failure: NonNullable<Doc<'calendarConsents'>['failure']>,
) {
  if (row.phase === 'connected') return;
  const destinationPending =
    row.destinationPending || (row.phase === 'creating-destination' && !row.calendarId);
  await ctx.db.patch(row._id, {
    phase: 'failed',
    failure,
    verifier: undefined,
    ...(destinationPending ? { destinationPending: true } : {}),
    ...(row.grant && row.cleanupState !== 'done'
      ? {
          // A non-idempotent insert may still return after cancellation, or
          // its response may be lost. Keep the grant until its ID is known.
          cleanupState: destinationPending ? ('blocked' as const) : ('pending' as const),
          cleanupNextAt: Date.now(),
          cleanupAttempts: row.cleanupAttempts ?? 0,
        }
      : row.phase === 'exchanging' && failure !== 'provider'
        ? { cleanupState: 'blocked' as const }
        : {}),
  });
  if (row.grant) {
    // A failed reauthorization must not revoke a grant while its old connection
    // can still write. Fence that connection first, retain entries, and drain
    // both protected grants before allowing another authorization.
    if (row.connectionId) {
      const connection = await ctx.db.get(row.connectionId);
      if (connection && connection.state !== 'disconnected') {
        const credential = connection.credential;
        await new CalendarSync(ctx).disconnect(row.ownerId, connection._id);
        await ctx.db.patch(connection._id, { disconnectPolicy: 'keep' });
        if (credential) {
          const id = await ctx.db.insert('calendarRevocations', {
            connectionId: connection._id,
            generation: connection.generation,
            ownerId: connection.ownerId,
            calendarId: connection.calendarId,
            credentialOwnerId: connection.credentialOwnerId ?? connection.ownerId,
            credential,
            state: 'pending',
            attempts: 0,
            nextAttemptAt: Date.now(),
          });
          await ctx.scheduler.runAfter(0, makeFunctionReference<'action'>('calendarAuth:revoke'), {
            id,
          });
        }
      }
    }
    if (!destinationPending)
      await ctx.scheduler.runAfter(
        0,
        makeFunctionReference<'action'>('calendarAuth:cleanupSetup'),
        {
          id: row._id,
        },
      );
  }
}
export const owner = internalQuery({
  args: {
    connectionId: v.optional(v.id('calendarConnections')),
    expectedPersonId: v.optional(v.id('people')),
  },
  handler: async (ctx, { connectionId, expectedPersonId }) => {
    const person = await currentPerson(ctx),
      identity = await ctx.auth.getUserIdentity();
    if (expectedPersonId !== undefined && person._id !== expectedPersonId) unavailable();
    if (!calendarSyncEnabled() || typeof identity?.sessionId !== 'string') unavailable();
    if ((await pendingRevocation(ctx, person._id)) || (await pendingSetupCleanup(ctx, person._id)))
      throw new ConvexError('Previous calendar permission removal is still pending.');
    const user = await authComponent.getAuthUser(ctx);
    let connection: Doc<'calendarConnections'> | null = null;
    if (connectionId) {
      connection = await ctx.db.get(connectionId);
      if (
        !connection ||
        connection.ownerId !== person._id ||
        connection.provider !== 'google' ||
        connection.state === 'initializing'
      )
        unavailable();
    }
    if (!connectionId) {
      for (const state of ['connected', 'initializing', 'needsReconnect'] as const) {
        const existing = await ctx.db
          .query('calendarConnections')
          .withIndex('ownerProviderState', (q) =>
            q.eq('ownerId', person._id).eq('provider', 'google').eq('state', state),
          )
          .first();
        if (existing)
          throw new ConvexError('Reconnect or disconnect the existing calendar connection first.');
      }
    }
    return { personId: person._id, userId: user._id, sessionId: identity.sessionId, connection };
  },
});
export const create = internalMutation({
  args: {
    ownerId: v.id('people'),
    authUserId: v.string(),
    sessionId: v.string(),
    stateHash: v.string(),
    verifier: v.string(),
    returnTo: v.union(v.literal('web'), v.literal('gaute'), v.literal('gaute-dev')),
    timeZone: v.string(),
    connectionId: v.optional(v.id('calendarConnections')),
    calendarId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const person = await currentPerson(ctx),
      identity = await ctx.auth.getUserIdentity();
    if (
      !calendarSyncEnabled() ||
      person._id !== args.ownerId ||
      identity?.subject !== args.authUserId ||
      identity?.sessionId !== args.sessionId
    )
      unavailable();
    if ((await pendingRevocation(ctx, person._id)) || (await pendingSetupCleanup(ctx, person._id)))
      unavailable();
    new Intl.DateTimeFormat('en', { timeZone: args.timeZone }).format(0);
    if (args.stateHash.length !== 64 || !args.verifier || args.verifier.length > 16384)
      unavailable();
    const recent = await ctx.db
      .query('calendarConsents')
      .withIndex('owner', (q) =>
        q.eq('ownerId', person._id).gte('createdAt', Date.now() - 3_600_000),
      )
      .take(11);
    if (recent.length >= 10)
      throw new ConvexError('Calendar connection limit reached. Try again later.');
    if (
      recent.some(
        (row) =>
          ['exchanging', 'grant-stored', 'creating-destination', 'destination-ready'].includes(
            row.phase,
          ) && row.expiresAt > Date.now(),
      )
    )
      throw new ConvexError('A calendar connection is already in progress.');
    for (const row of recent)
      if (row.phase === 'pending')
        await ctx.db.patch(row._id, { phase: 'failed', failure: 'cancelled', verifier: undefined });
    return ctx.db.insert('calendarConsents', {
      ...args,
      phase: 'pending',
      createdAt: Date.now(),
      expiresAt: Date.now() + 10 * 60_000,
    });
  },
});
export const claim = internalMutation({
  args: { stateHash: v.string(), cancelled: v.boolean() },
  handler: async (ctx, { stateHash, cancelled }) => {
    const consent = await ctx.db
      .query('calendarConsents')
      .withIndex('state', (q) => q.eq('stateHash', stateHash))
      .unique();
    if (!consent || consent.phase !== 'pending') return null;
    if (cancelled || !calendarSyncEnabled() || !(await active(ctx, consent))) {
      await ctx.db.patch(consent._id, {
        phase: 'failed',
        failure: cancelled ? 'cancelled' : 'expired',
        verifier: undefined,
      });
      return { ...consent, phase: 'failed' as const };
    }
    await ctx.db.patch(consent._id, { phase: 'exchanging' });
    return consent;
  },
});
export const saveGrant = internalMutation({
  args: { id: v.id('calendarConsents'), grant: v.string() },
  handler: async (ctx, { id, grant }) => {
    const row = await ctx.db.get(id);
    if (
      !row ||
      !['exchanging', 'failed'].includes(row.phase) ||
      row.grant ||
      !grant ||
      grant.length > 16384
    )
      unavailable();
    // Retain a late returned credential even if the initiating session expired.
    // It may be used only for cleanup, never to install a connection.
    if (row.phase === 'failed' || !(await active(ctx, row)) || !calendarSyncEnabled()) {
      await ctx.db.patch(id, { grant });
      await failConsent(ctx, { ...row, grant }, row.failure ?? 'expired');
      return false;
    }
    await ctx.db.patch(id, { grant, verifier: undefined, phase: 'grant-stored' });
    return true;
  },
});
export const creatingDestination = internalMutation({
  args: { id: v.id('calendarConsents') },
  handler: async (ctx, { id }) => {
    const row = await ctx.db.get(id);
    if (!row || row.phase !== 'grant-stored' || !(await active(ctx, row)) || !calendarSyncEnabled())
      unavailable();
    // A crash after Google's non-idempotent secondary-calendar insert is an
    // explicit interrupted setup. Never blindly insert a second destination.
    await ctx.db.patch(id, {
      phase: 'creating-destination',
      destinationPending: !row.calendarId,
    });
  },
});
export const destination = internalMutation({
  args: { id: v.id('calendarConsents'), calendarId: v.string() },
  handler: async (ctx, { id, calendarId }) => {
    const row = await ctx.db.get(id);
    if (
      !row ||
      !(
        row.phase === 'creating-destination' ||
        (row.phase === 'failed' && row.destinationPending)
      ) ||
      (row.calendarId && row.calendarId !== calendarId) ||
      !calendarId ||
      calendarId === 'primary' ||
      calendarId.length > 1024
    )
      unavailable();
    if (row.phase === 'failed') {
      await ctx.db.patch(id, { calendarId, destinationPending: false });
      await failConsent(
        ctx,
        { ...row, calendarId, destinationPending: false },
        row.failure ?? 'setup-interrupted',
      );
      return false;
    }
    await ctx.db.patch(id, {
      calendarId,
      destinationPending: false,
      phase: 'destination-ready',
    });
    return true;
  },
});
export const install = internalMutation({
  args: { id: v.id('calendarConsents'), credential: v.string() },
  handler: async (ctx, { id, credential }) => {
    const row = await ctx.db.get(id);
    if (!row || row.phase !== 'destination-ready' || !row.calendarId || !(await active(ctx, row)))
      unavailable();
    if (
      (await pendingRevocation(ctx, row.ownerId)) ||
      (await pendingSetupCleanup(ctx, row.ownerId))
    )
      unavailable();
    const connectionId = await new CalendarSync(ctx).register({
      ownerId: row.ownerId,
      provider: 'google',
      calendarId: row.calendarId,
      credential,
      initialize: true,
      ...(row.connectionId ? { connectionId: row.connectionId } : {}),
    });
    await ctx.db.patch(id, {
      connectionId,
      phase: 'connected',
      verifier: undefined,
      grant: undefined,
    });
    await ctx.scheduler.runAfter(0, makeFunctionReference<'mutation'>('calendarConsent:backfill'), {
      ownerId: row.ownerId,
      connectionId,
      generation: (await ctx.db.get(connectionId))!.generation,
    });
    return connectionId;
  },
});
export const fail = internalMutation({
  args: {
    id: v.id('calendarConsents'),
    failure: v.union(
      v.literal('provider'),
      v.literal('setup-interrupted'),
      v.literal('account-mismatch'),
    ),
  },
  handler: async (ctx, { id, failure }) => {
    const row = await ctx.db.get(id);
    if (row && row.phase !== 'connected') await failConsent(ctx, row, row.failure ?? failure);
  },
});
export const status = query({
  args: {},
  handler: async (ctx) => {
    const person = await currentPerson(ctx),
      connections = [];
    for (const state of ['connected', 'initializing', 'needsReconnect', 'disconnected'] as const)
      for (const row of await ctx.db
        .query('calendarConnections')
        .withIndex('ownerProviderState', (q) =>
          q.eq('ownerId', person._id).eq('provider', 'google').eq('state', state),
        )
        .order('desc')
        .take(10))
        connections.push({
          hasPending: Boolean(
            await ctx.db
              .query('calendarEntries')
              .withIndex('connectionState', (q) =>
                q.eq('connectionId', row._id).eq('state', 'pending'),
              )
              .first(),
          ),
          hasPaused: Boolean(
            await ctx.db
              .query('calendarEntries')
              .withIndex('connectionState', (q) =>
                q.eq('connectionId', row._id).eq('state', 'blocked'),
              )
              .first(),
          ),
          lastSuccessAt:
            (
              await ctx.db
                .query('calendarEntries')
                .withIndex('connectionSuccess', (q) => q.eq('connectionId', row._id))
                .order('desc')
                .first()
            )?.lastSuccessAt ?? null,
          id: row._id,
          provider: row.provider,
          state: row.state,
          updatedAt: row.updatedAt,
        });
    const consent = await ctx.db
      .query('calendarConsents')
      .withIndex('owner', (q) => q.eq('ownerId', person._id))
      .order('desc')
      .first();
    return {
      googleAvailable:
        calendarSyncEnabled() &&
        Boolean(
          process.env.GAUTE_GOOGLE_CALENDAR_CLIENT_ID &&
          process.env.GAUTE_GOOGLE_CALENDAR_CLIENT_SECRET &&
          process.env.GAUTE_GOOGLE_CALENDAR_REDIRECT_URI &&
          process.env.GAUTE_CALENDAR_TOKEN_KEYS,
        ),
      appleAvailable: false as const,
      connections,
      permissionRemoval:
        (await pendingRevocation(ctx, person._id))?.state ??
        (await pendingSetupCleanup(ctx, person._id))?.cleanupState ??
        null,
      setup: consent
        ? {
            id: consent._id,
            phase:
              consent.phase === 'pending' && consent.expiresAt <= Date.now()
                ? ('failed' as const)
                : consent.phase,
            failure: consent.failure ?? null,
          }
        : null,
    };
  },
});
export const cancel = internalMutation({
  args: { id: v.id('calendarConsents'), expectedPersonId: v.optional(v.id('people')) },
  handler: async (ctx, { id, expectedPersonId }) => {
    const person = await currentPerson(ctx),
      row = await ctx.db.get(id);
    if (expectedPersonId !== undefined && person._id !== expectedPersonId) unavailable();
    if (row?.ownerId !== person._id) unavailable();
    if (!['connected', 'failed'].includes(row.phase)) await failConsent(ctx, row, 'cancelled');
  },
});
export const stop = internalMutation({
  args: {
    connectionId: v.id('calendarConnections'),
    keepEntries: v.literal(true),
    expectedPersonId: v.optional(v.id('people')),
  },
  handler: async (ctx, { connectionId, expectedPersonId }) => {
    const person = await currentPerson(ctx),
      connection = await ctx.db.get(connectionId);
    if (expectedPersonId !== undefined && person._id !== expectedPersonId) unavailable();
    if (!connection || connection.ownerId !== person._id || connection.provider !== 'google')
      unavailable();
    const previous = await ctx.db
      .query('calendarRevocations')
      .withIndex('connection', (q) =>
        q.eq('connectionId', connectionId).eq('generation', connection.generation),
      )
      .unique();
    if (previous) return previous._id;
    if (connection.state === 'disconnected') return null;
    const id = await ctx.db.insert('calendarRevocations', {
      connectionId,
      generation: connection.generation,
      ownerId: person._id,
      calendarId: connection.calendarId,
      credentialOwnerId: connection.credentialOwnerId ?? connection.ownerId,
      credential: connection.credential,
      state: connection.credential ? 'pending' : 'done',
      attempts: 0,
      nextAttemptAt: Date.now(),
    });
    await appendPrivacyLedger(ctx, {
      kind: 'calendar-disconnect',
      ownerId: person._id,
      recordId: connectionId,
    });
    await new CalendarSync(ctx).disconnect(person._id, connectionId);
    await ctx.db.patch(connectionId, { disconnectPolicy: 'keep' });
    if (connection.credential)
      await ctx.scheduler.runAfter(0, makeFunctionReference<'action'>('calendarAuth:revoke'), {
        id,
      });
    return id;
  },
});
export const claimRevocation = internalMutation({
  args: { id: v.id('calendarRevocations') },
  handler: async (ctx, { id }) => {
    const row = await ctx.db.get(id);
    if (
      !row ||
      row.state !== 'pending' ||
      !row.credential ||
      row.nextAttemptAt > Date.now() ||
      (row.leaseUntil && row.leaseUntil > Date.now())
    )
      return null;
    await ctx.db.patch(id, { attempts: row.attempts + 1, leaseUntil: Date.now() + 120_000 });
    return { ...row, attempt: row.attempts + 1 };
  },
});
export const finishRevocation = internalMutation({
  args: { id: v.id('calendarRevocations'), attempt: v.number(), success: v.boolean() },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.id);
    if (!row || row.state !== 'pending' || row.attempts !== args.attempt) return;
    if (args.success)
      await ctx.db.patch(row._id, { state: 'done', credential: undefined, leaseUntil: undefined });
    else {
      const nextAttemptAt = Date.now() + Math.min(3_600_000, 5000 * 2 ** row.attempts);
      await ctx.db.patch(row._id, {
        state: row.attempts >= 8 ? 'blocked' : 'pending',
        leaseUntil: undefined,
        nextAttemptAt,
      });
      if (row.attempts < 8)
        await ctx.scheduler.runAfter(
          nextAttemptAt - Date.now(),
          makeFunctionReference<'action'>('calendarAuth:revoke'),
          { id: row._id },
        );
    }
  },
});
export const recoverRevocations = internalMutation({
  args: {},
  handler: async (ctx) => {
    if (process.env.GAUTE_RESTORE_MODE === '1') return;
    if (calendarSyncEnabled())
      for (const connection of await ctx.db
        .query('calendarConnections')
        .withIndex('initialization', (q) => q.eq('state', 'initializing'))
        .take(50)) {
        const ownerId = ctx.db.normalizeId('people', connection.ownerId);
        if (ownerId)
          await ctx.scheduler.runAfter(
            0,
            makeFunctionReference<'mutation'>('calendarConsent:backfill'),
            { ownerId, connectionId: connection._id, generation: connection.generation },
          );
      }
    for (const phase of [
      'pending',
      'exchanging',
      'grant-stored',
      'creating-destination',
      'destination-ready',
    ] as const) {
      for (const row of await ctx.db
        .query('calendarConsents')
        .withIndex('phaseExpiry', (q) => q.eq('phase', phase).lte('expiresAt', Date.now()))
        .take(50))
        await failConsent(ctx, row, phase === 'pending' ? 'expired' : 'setup-interrupted');
    }
    for (const row of await ctx.db
      .query('calendarConsents')
      .withIndex('cleanupDue', (q) =>
        q.eq('cleanupState', 'pending').lte('cleanupNextAt', Date.now()),
      )
      .take(100)) {
      if (!row.cleanupLeaseUntil || row.cleanupLeaseUntil <= Date.now())
        await ctx.scheduler.runAfter(
          0,
          makeFunctionReference<'action'>('calendarAuth:cleanupSetup'),
          { id: row._id },
        );
    }
    for (const row of await ctx.db
      .query('calendarRevocations')
      .withIndex('due', (q) => q.eq('state', 'pending').lte('nextAttemptAt', Date.now()))
      .take(100))
      if (!row.leaseUntil || row.leaseUntil <= Date.now())
        await ctx.scheduler.runAfter(0, makeFunctionReference<'action'>('calendarAuth:revoke'), {
          id: row._id,
        });
  },
});
export const backfill = internalMutation({
  args: {
    ownerId: v.id('people'),
    connectionId: v.id('calendarConnections'),
    generation: v.number(),
    stage: v.optional(v.union(v.literal('sources'), v.literal('members'))),
    cursor: v.optional(v.string()),
    // Fixed member cutoff: a pagination cursor is bound to its exact range.
    since: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const person = await ctx.db.get(args.ownerId),
      connection = await ctx.db.get(args.connectionId);
    if (
      !person ||
      person.deletedAt !== undefined ||
      connection?.ownerId !== person._id ||
      connection.state !== 'initializing' ||
      connection.generation !== args.generation ||
      !calendarSyncEnabled()
    )
      return;
    if (args.stage !== 'members') {
      const page = await ctx.db
        .query('calendarSources')
        .withIndex('source', (q) => q.eq('connectionId', args.connectionId))
        .paginate({ cursor: args.cursor ?? null, numItems: 50 });
      for (const source of page.page) {
        const eventId = ctx.db.normalizeId('privateEvents', source.eventKey);
        const event = eventId ? await ctx.db.get(eventId) : null;
        const member = eventId
          ? await ctx.db
              .query('eventMembers')
              .withIndex('eventPerson', (q) => q.eq('eventId', eventId).eq('personId', person._id))
              .unique()
          : null;
        if (event && member) await new EventModel(ctx, person).refreshCalendar(event._id);
        else
          await new CalendarSync(ctx).setDesired({
            connectionId: connection._id,
            eventKey: source.eventKey,
            revision: source.revision + 1,
            projection: null,
          });
      }
      await ctx.scheduler.runAfter(
        0,
        makeFunctionReference<'mutation'>('calendarConsent:backfill'),
        {
          ...args,
          stage: page.isDone ? 'members' : 'sources',
          cursor: page.isDone ? undefined : page.continueCursor,
          since: undefined,
        },
      );
      return;
    }
    const since = args.cursor === undefined || args.since === undefined ? Date.now() : args.since;
    const page = await ctx.db
      .query('eventMembers')
      .withIndex('personTime', (q) => q.eq('personId', person._id).gt('endsAt', since))
      .paginate({ cursor: args.cursor ?? null, numItems: 50 });
    for (const member of page.page)
      if (!['left', 'removed'].includes(member.state))
        await new EventModel(ctx, person).refreshCalendar(member.eventId);
    if (!page.isDone)
      await ctx.scheduler.runAfter(
        0,
        makeFunctionReference<'mutation'>('calendarConsent:backfill'),
        { ...args, since, cursor: page.continueCursor },
      );
    else {
      // No provider write can run until every old mapping has current event
      // eligibility, including cancellations/removals while disconnected.
      await ctx.db.patch(connection._id, { state: 'connected', updatedAt: Date.now() });
      await ctx.scheduler.runAfter(
        0,
        makeFunctionReference<'mutation'>('calendarSync:reconnectPage'),
        { connectionId: connection._id },
      );
    }
  },
});
export type ConsentOwner = {
  personId: Id<'people'>;
  userId: string;
  sessionId: string;
  connection: Doc<'calendarConnections'> | null;
};

export const claimSetupCleanup = internalMutation({
  args: { id: v.id('calendarConsents') },
  handler: async (ctx, { id }) => {
    const row = await ctx.db.get(id);
    if (
      !row ||
      row.phase !== 'failed' ||
      row.cleanupState !== 'pending' ||
      row.destinationPending ||
      !row.grant ||
      (row.cleanupNextAt ?? 0) > Date.now() ||
      (row.cleanupLeaseUntil ?? 0) > Date.now()
    )
      return null;
    // Do not revoke an old failed setup underneath a newer successful grant.
    // New creation/installation is fenced while cleanup is pending.
    const connected = await ctx.db
      .query('calendarConnections')
      .withIndex('ownerProviderState', (q) =>
        q.eq('ownerId', row.ownerId).eq('provider', 'google').eq('state', 'connected'),
      )
      .first();
    if (connected) {
      await ctx.db.patch(id, { cleanupState: 'blocked' });
      return null;
    }
    const attempt = (row.cleanupAttempts ?? 0) + 1;
    await ctx.db.patch(id, { cleanupAttempts: attempt, cleanupLeaseUntil: Date.now() + 120_000 });
    return { ...row, attempt };
  },
});
export const finishSetupCleanup = internalMutation({
  args: { id: v.id('calendarConsents'), attempt: v.number(), success: v.boolean() },
  handler: async (ctx, { id, attempt, success }) => {
    const row = await ctx.db.get(id);
    if (!row || row.cleanupState !== 'pending' || row.cleanupAttempts !== attempt) return;
    const cleanupNextAt = Date.now() + Math.min(3_600_000, 5000 * 2 ** attempt);
    await ctx.db.patch(
      id,
      success
        ? { cleanupState: 'done', grant: undefined, cleanupLeaseUntil: undefined }
        : {
            cleanupState: attempt >= 8 ? 'blocked' : 'pending',
            cleanupNextAt,
            cleanupLeaseUntil: undefined,
          },
    );
    if (!success && attempt < 8)
      await ctx.scheduler.runAfter(
        cleanupNextAt - Date.now(),
        makeFunctionReference<'action'>('calendarAuth:cleanupSetup'),
        { id },
      );
  },
});
