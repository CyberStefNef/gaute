import { makeFunctionReference } from 'convex/server';
import { sharingEnabled } from './sharingPolicy';
import { v } from 'convex/values';
import { internalMutation, internalQuery, type MutationCtx } from './_generated/server';
import { eventMembership } from './eventPolicy';
import { eventCalendarProjection } from './eventCalendarProjection';
import type { Doc, Id } from './_generated/dataModel';
import { calendarProjectionValidator, calendarProviderValidator } from './calendarSchema';
import {
  calendarProjection,
  nextDate,
  projectionKey,
  type CalendarProjection,
} from '../server/calendar/model';

const delivery = makeFunctionReference<'action', { id: Id<'calendarEntries'> }>(
  'calendarDelivery:deliver',
);
const recoverRef = makeFunctionReference<'mutation'>('calendarSync:recover');
const idArgs = { id: v.id('calendarEntries') };
const LEASE_MS = 120_000;
const RECONCILE_MS = 15 * 60_000;
const TOMBSTONE_MS = 7 * 86_400_000;
/** Google Calendar is available wherever its OAuth client and token keys are configured. */
export function calendarConfigured() {
  return Boolean(
    process.env.GAUTE_GOOGLE_CALENDAR_CLIENT_ID &&
    process.env.GAUTE_GOOGLE_CALENDAR_CLIENT_SECRET &&
    process.env.GAUTE_GOOGLE_CALENDAR_REDIRECT_URI &&
    process.env.GAUTE_CALENDAR_TOKEN_KEYS,
  );
}
export function calendarSyncEnabled() {
  return process.env.GAUTE_RESTORE_MODE !== '1' && calendarConfigured();
}
/** New or changed calendar entries disclose event details; the sharing pause
 * stops them, while withdrawals (desired: null) still clean up. */
function calendarWritesAllowed() {
  return calendarSyncEnabled() && sharingEnabled();
}

async function sourceStillEligible(
  ctx: Pick<import('./_generated/server').QueryCtx, 'db'>,
  entry: import('./_generated/dataModel').Doc<'calendarEntries'>,
  connection: import('./_generated/dataModel').Doc<'calendarConnections'>,
) {
  if (!entry.desired) return true; // Explicit withdrawal must remain deliverable.
  const source = await ctx.db
    .query('calendarSources')
    .withIndex('entry', (q) => q.eq('currentEntry', entry._id))
    .unique();
  if (!source) return false;
  const eventId = ctx.db.normalizeId('privateEvents', source.eventKey),
    personId = ctx.db.normalizeId('people', connection.ownerId);
  // Generic adapter/failure proofs use non-domain source keys. Application event
  // mappings always use both real identifiers and receive the live policy check.
  if (!eventId || !personId) return true;
  const event = await ctx.db.get(eventId),
    member = await eventMembership(ctx, eventId, personId);
  return Boolean(
    event &&
    member &&
    projectionKey(await eventCalendarProjection(ctx, event, member)) ===
      projectionKey(entry.desired),
  );
}

export class CalendarSync {
  constructor(private ctx: MutationCtx) {}
  private async schedule(entry: Doc<'calendarEntries'>, delay = 0) {
    const scheduledJob = await this.ctx.scheduler.runAfter(delay, delivery, { id: entry._id });
    await this.ctx.db.patch(entry._id, { scheduledJob, nextAttemptAt: Date.now() + delay });
  }
  async register(input: {
    ownerId: string;
    provider: 'google' | 'apple';
    calendarId: string;
    credential: string;
    connectionId?: Id<'calendarConnections'>;
    initialize?: boolean;
  }) {
    if (!calendarSyncEnabled() || input.provider !== 'google')
      throw Error('Calendar provider is unavailable.');
    if (
      !/^[A-Za-z0-9_-]{1,128}$/.test(input.ownerId) ||
      !input.calendarId ||
      input.calendarId === 'primary' ||
      input.calendarId.length > 1024 ||
      !input.credential ||
      input.credential.length > 32_000
    )
      throw Error('Invalid calendar grant.');
    const now = Date.now();
    for (const state of ['connected', 'initializing', 'needsReconnect'] as const) {
      const existing = await this.ctx.db
        .query('calendarConnections')
        .withIndex('ownerProviderState', (q) =>
          q.eq('ownerId', input.ownerId).eq('provider', input.provider).eq('state', state),
        )
        .first();
      if (existing && !input.connectionId)
        throw Error('An existing calendar connection requires explicit reconnection.');
    }
    if (input.connectionId) {
      const connection = await this.ctx.db.get(input.connectionId);
      if (
        !connection ||
        connection.ownerId !== input.ownerId ||
        connection.provider !== input.provider ||
        connection.calendarId !== input.calendarId
      )
        throw Error('Reconnect must verify the same owner and destination.');
      await this.ctx.db.patch(connection._id, {
        credential: input.credential,
        credentialOwnerId: input.ownerId,
        state: input.initialize ? 'initializing' : 'connected',
        generation: connection.generation + 1,
        updatedAt: now,
      });
      if (!input.initialize)
        await this.ctx.scheduler.runAfter(
          0,
          makeFunctionReference<'mutation'>('calendarSync:reconnectPage'),
          { connectionId: connection._id },
        );
      return connection._id;
    }
    return this.ctx.db.insert('calendarConnections', {
      ownerId: input.ownerId,
      provider: input.provider,
      calendarId: input.calendarId,
      credential: input.credential,
      state: input.initialize ? 'initializing' : 'connected',
      generation: 1,
      createdAt: now,
      updatedAt: now,
    });
  }
  async setDesired(input: {
    connectionId: Id<'calendarConnections'>;
    eventKey: string;
    revision: number;
    projection: CalendarProjection | null;
  }) {
    if (
      !/^[A-Za-z0-9_-]{1,128}$/.test(input.eventKey) ||
      !Number.isSafeInteger(input.revision) ||
      input.revision < 1
    )
      throw Error('Invalid calendar source revision.');
    const desired = input.projection ? calendarProjection(input.projection) : null;
    if (desired && !calendarSyncEnabled()) throw Error('Calendar synchronization is disabled.');
    const connection = await this.ctx.db.get(input.connectionId);
    if (!connection || connection.state === 'disconnected')
      throw Error('Calendar connection is unavailable.');
    const source = await this.ctx.db
      .query('calendarSources')
      .withIndex('source', (q) =>
        q.eq('connectionId', input.connectionId).eq('eventKey', input.eventKey),
      )
      .unique();
    const fingerprint = projectionKey(desired);
    if (source) {
      const sourceRevision = source.sourceRevision ?? source.revision;
      if (input.revision < sourceRevision) return source.currentEntry;
      if (input.revision === sourceRevision) {
        if (fingerprint === source.fingerprint) return source.currentEntry;
        // Time and live access can withdraw an event without changing its
        // producer revision. Accept only an authoritative domain withdrawal;
        // stale projections and generic revision reuse must still fail.
        const eventId = this.ctx.db.normalizeId('privateEvents', input.eventKey),
          personId = this.ctx.db.normalizeId('people', connection.ownerId),
          event = eventId ? await this.ctx.db.get(eventId) : null,
          member = eventId && personId ? await eventMembership(this.ctx, eventId, personId) : null;
        if (
          desired !== null ||
          !event ||
          !member ||
          event.revision !== input.revision ||
          (await eventCalendarProjection(this.ctx, event, member)) !== null
        )
          throw Error('Calendar revision was reused with different data.');
      }
    }
    // Delivery revisions remain monotonic after a time-driven withdrawal has
    // advanced beyond the producer. Remember producer ordering independently.
    const revision = source ? Math.max(input.revision, source.revision + 1) : input.revision;
    if (source?.suppressedRevision !== undefined && source.fingerprint === fingerprint) {
      await this.ctx.db.patch(source._id, {
        revision,
        sourceRevision: input.revision,
        suppressedRevision: revision,
      });
      await this.ctx.db.patch(source.currentEntry, {
        revision,
        state: 'blocked',
        lastError: 'conflict',
      });
      return source.currentEntry;
    }
    const previous = source ? await this.ctx.db.get(source.currentEntry) : null;
    const now = Date.now();
    const retireAt = desired
      ? (desired.when.kind === 'time'
          ? desired.when.end
          : Date.parse(nextDate(desired.when.date) + 'T00:00:00Z') + 86_400_000) + TOMBSTONE_MS
      : now + TOMBSTONE_MS;
    let id: Id<'calendarEntries'>;
    if (
      previous &&
      !(desired !== null && (previous.desired === null || source?.suppressedRevision !== undefined))
    ) {
      id = previous._id;
      await this.ctx.db.patch(id, {
        desired,
        revision,
        state: 'pending',
        attempts: 0,
        lastError: undefined,
        retireAt,
      });
      if (!previous.lease) await this.schedule(previous);
    } else {
      if (previous && source?.suppressedRevision !== undefined) {
        await this.ctx.db.patch(previous._id, {
          desired: null,
          revision: previous.revision + 1,
          state: 'pending',
          attempts: 0,
          retireAt: now + TOMBSTONE_MS,
        });
        if (!previous.lease) await this.schedule(previous);
      }
      // Keep the withdrawn record for cleanup/reconciliation. A new incarnation
      // cannot reuse a Google ID that may already have a cancellation tombstone.
      id = await this.ctx.db.insert('calendarEntries', {
        connectionId: input.connectionId,
        uid: crypto.randomUUID().replaceAll('-', ''),
        desired,
        revision,
        state: 'pending',
        attempts: 0,
        nextAttemptAt: now,
        reconcileAt: now,
        retireAt,
      });
      await this.schedule((await this.ctx.db.get(id))!);
    }
    if (source)
      await this.ctx.db.patch(source._id, {
        revision,
        sourceRevision: input.revision,
        fingerprint,
        suppressedRevision: undefined,
        currentEntry: id,
      });
    else
      await this.ctx.db.insert('calendarSources', {
        connectionId: input.connectionId,
        eventKey: input.eventKey,
        revision,
        sourceRevision: input.revision,
        fingerprint,

        currentEntry: id,
      });
    return id;
  }
  async disconnect(ownerId: string, connectionId: Id<'calendarConnections'>) {
    const connection = await this.ctx.db.get(connectionId);
    if (!connection || connection.ownerId !== ownerId)
      throw Error('Calendar connection is unavailable.');
    // Explicit keep-existing-entries policy. The connection's credential is
    // removed immediately. Removing existing entries needs a separate consented
    // drain-before-revoke workflow; callers cannot silently request that here.
    await this.ctx.db.patch(connectionId, {
      state: 'disconnected',
      disconnectPolicy: 'keep',
      credential: undefined,
      generation: connection.generation + 1,
      updatedAt: Date.now(),
    });
  }
  async claim(id: Id<'calendarEntries'>) {
    const entry = await this.ctx.db.get(id),
      now = Date.now();
    if (
      !entry ||
      entry.state !== 'pending' ||
      entry.nextAttemptAt > now ||
      (entry.lease && entry.lease.expiresAt > now)
    )
      return null;
    const connection = await this.ctx.db.get(entry.connectionId);
    if (
      connection?.state !== 'connected' ||
      !connection.credential ||
      (entry.desired && !calendarWritesAllowed())
    )
      return null;
    if (entry.desired) {
      const source = await this.ctx.db
        .query('calendarSources')
        .withIndex('entry', (q) => q.eq('currentEntry', entry._id))
        .unique();
      if (source?.suppressedRevision !== undefined) {
        await this.ctx.db.patch(entry._id, { state: 'blocked', lastError: 'conflict' });
        return null;
      }
    }
    if (!(await sourceStillEligible(this.ctx, entry, connection))) {
      await this.ctx.db.patch(entry._id, {
        state: 'blocked',
        lastError: 'unavailable',
        lease: undefined,
      });
      return null;
    }
    const token = crypto.randomUUID();
    await this.ctx.db.patch(id, {
      lease: { token, expiresAt: now + LEASE_MS },
      attempts: entry.attempts + 1,
      nextAttemptAt: now + LEASE_MS,
    });
    return {
      id,
      token,
      revision: entry.revision,
      generation: connection.generation,
      uid: entry.uid,
      previouslyApplied: entry.lastSuccessAt !== undefined,
      desired: entry.desired
        ? { uid: entry.uid, revision: entry.revision, projection: entry.desired }
        : null,
      connection: {
        id: connection._id,
        ownerId: connection.ownerId,
        credentialOwnerId: connection.credentialOwnerId ?? connection.ownerId,
        provider: connection.provider,
        calendarId: connection.calendarId,
        credential: connection.credential,
      },
    };
  }
  async finish(input: {
    id: Id<'calendarEntries'>;
    token: string;
    revision: number;
    generation: number;
    result: 'ok' | 'stale' | 'retry' | 'reconnect' | 'conflict' | 'unavailable' | 'recreate';
    retryAfterMs?: number;
  }) {
    const entry = await this.ctx.db.get(input.id);
    if (!entry) return;
    if (entry.lease?.token !== input.token) {
      if (entry.state === 'synced') {
        await this.ctx.db.patch(entry._id, { state: 'pending', attempts: 0 });
        await this.schedule(entry);
      }
      return;
    }
    await this.ctx.db.patch(entry._id, { lease: undefined });
    const connection = await this.ctx.db.get(entry.connectionId);
    if (connection?.state !== 'connected') return;
    if (connection.generation !== input.generation) {
      await this.schedule(entry);
      return;
    }
    if (input.result === 'reconnect') {
      await this.ctx.db.patch(connection._id, { state: 'needsReconnect', updatedAt: Date.now() });
      await this.ctx.db.patch(entry._id, { lastError: 'reconnect' });
      return;
    }
    if (entry.revision !== input.revision || input.result === 'stale') {
      if (
        entry.revision === input.revision &&
        !(await sourceStillEligible(this.ctx, entry, connection))
      ) {
        await this.ctx.db.patch(entry._id, { state: 'blocked', lastError: 'unavailable' });
        return;
      }
      await this.schedule(entry);
      return;
    }
    if (input.result === 'recreate') {
      const source = await this.ctx.db
        .query('calendarSources')
        .withIndex('entry', (q) => q.eq('currentEntry', entry._id))
        .unique();
      // A user-removed provider entry stays removed for this Gaute revision.
      // Only a later deliberate event/RSVP change can create a new incarnation.
      if (source && entry.desired)
        await this.ctx.db.patch(source._id, { suppressedRevision: source.revision });
      await this.ctx.db.patch(entry._id, { state: 'blocked', lastError: 'conflict' });
      return;
    }
    if (input.result === 'ok') {
      await this.ctx.db.patch(entry._id, {
        state: 'synced',
        appliedRevision: input.revision,
        attempts: 0,
        lastSuccessAt: Date.now(),
        lastError: undefined,
        reconcileAt: Date.now() + RECONCILE_MS,
      });
    } else if (
      input.result === 'conflict' ||
      input.result === 'unavailable' ||
      entry.attempts >= 8
    ) {
      await this.ctx.db.patch(entry._id, {
        state: 'blocked',
        lastError: input.result,
      });
    } else {
      await this.ctx.db.patch(entry._id, { lastError: 'retry' });
      await this.schedule(
        entry,
        Math.max(
          Math.min(input.retryAfterMs ?? 0, 3600_000),
          Math.min(300_000, 1000 * 2 ** (entry.attempts - 1)),
        ),
      );
    }
  }
}

// Internal only: these take already-authorized projections/grants, never public
// person IDs, invite capabilities or client-supplied social records as proof.
export const register = internalMutation({
  args: {
    ownerId: v.string(),
    provider: calendarProviderValidator,
    calendarId: v.string(),
    credential: v.string(),
    connectionId: v.optional(v.id('calendarConnections')),
    initialize: v.optional(v.boolean()),
  },
  handler: (ctx, input) => new CalendarSync(ctx).register(input),
});
export const setDesired = internalMutation({
  args: {
    connectionId: v.id('calendarConnections'),
    eventKey: v.string(),
    revision: v.number(),
    projection: v.union(v.null(), calendarProjectionValidator),
  },
  handler: (ctx, input) => new CalendarSync(ctx).setDesired(input),
});
export const disconnect = internalMutation({
  args: {
    ownerId: v.string(),
    connectionId: v.id('calendarConnections'),
    keepEntries: v.literal(true),
  },
  handler: (ctx, input) => new CalendarSync(ctx).disconnect(input.ownerId, input.connectionId),
});
export const claim = internalMutation({
  args: idArgs,
  handler: (ctx, { id }) => new CalendarSync(ctx).claim(id),
});
export const finish = internalMutation({
  args: {
    ...idArgs,
    token: v.string(),
    revision: v.number(),
    generation: v.number(),
    retryAfterMs: v.optional(v.number()),
    result: v.union(
      v.literal('ok'),
      v.literal('stale'),
      v.literal('retry'),
      v.literal('reconnect'),
      v.literal('conflict'),
      v.literal('unavailable'),
      v.literal('recreate'),
    ),
  },
  handler: (ctx, input) => new CalendarSync(ctx).finish(input),
});
export const authorize = internalQuery({
  args: { ...idArgs, token: v.string(), revision: v.number(), generation: v.number() },
  handler: async (ctx, input) => {
    const entry = await ctx.db.get(input.id);
    if (
      !entry ||
      entry.revision !== input.revision ||
      entry.lease?.token !== input.token ||
      entry.lease.expiresAt <= Date.now() ||
      (entry.desired && !calendarWritesAllowed())
    )
      return false;
    const connection = await ctx.db.get(entry.connectionId);
    return (
      connection?.state === 'connected' &&
      connection.generation === input.generation &&
      (await sourceStillEligible(ctx, entry, connection))
    );
  },
});
export const rotateCredential = internalMutation({
  args: {
    connectionId: v.id('calendarConnections'),
    generation: v.number(),
    expectedCredential: v.string(),
    credential: v.string(),
  },
  handler: async (ctx, input) => {
    const connection = await ctx.db.get(input.connectionId);
    if (
      connection?.state !== 'connected' ||
      connection.generation !== input.generation ||
      connection.credential !== input.expectedCredential
    )
      throw Error('Calendar grant changed.');
    await ctx.db.patch(connection._id, { credential: input.credential, updatedAt: Date.now() });
  },
});
export const status = internalQuery({
  args: {
    ownerId: v.string(),
    connectionId: v.id('calendarConnections'),
    cursor: v.optional(v.string()),
  },
  handler: async (ctx, input) => {
    const connection = await ctx.db.get(input.connectionId);
    if (!connection || connection.ownerId !== input.ownerId)
      throw Error('Calendar connection is unavailable.');
    const page = await ctx.db
      .query('calendarEntries')
      .withIndex('connection', (q) => q.eq('connectionId', input.connectionId))
      .paginate({ cursor: input.cursor ?? null, numItems: 100 });
    return {
      provider: connection.provider,
      state: connection.state,
      syncEnabled: calendarSyncEnabled(),
      entries: page.page.map((entry) => ({
        id: entry._id,
        state: entry.state,
        revision: entry.revision,
        appliedRevision: entry.appliedRevision ?? null,
        lastSuccessAt: entry.lastSuccessAt ?? null,
        error: entry.lastError ?? null,
      })),
      isDone: page.isDone,
      continueCursor: page.continueCursor,
    };
  },
});
export const reconnectPage = internalMutation({
  args: { connectionId: v.id('calendarConnections'), cursor: v.optional(v.string()) },
  handler: async (ctx, input) => {
    const connection = await ctx.db.get(input.connectionId);
    if (connection?.state !== 'connected') return;
    const page = await ctx.db
      .query('calendarEntries')
      .withIndex('connection', (q) => q.eq('connectionId', input.connectionId))
      .paginate({ cursor: input.cursor ?? null, numItems: 100 });
    for (const entry of page.page)
      if (entry.state !== 'retired')
        await ctx.db.patch(entry._id, {
          state: 'pending',
          attempts: 0,
          nextAttemptAt: Date.now(),
          lastError: undefined,
        });
    if (!page.isDone)
      await ctx.scheduler.runAfter(
        0,
        makeFunctionReference<'mutation'>('calendarSync:reconnectPage'),
        { connectionId: input.connectionId, cursor: page.continueCursor },
      );
    await ctx.scheduler.runAfter(0, recoverRef, {});
  },
});
export const recover = internalMutation({
  args: {},
  handler: async (ctx) => {
    if (process.env.GAUTE_RESTORE_MODE === '1') return;
    const now = Date.now();
    const synced = await ctx.db
      .query('calendarEntries')
      .withIndex('reconcile', (q) => q.eq('state', 'synced').lte('reconcileAt', now))
      .take(100);
    for (const entry of synced) {
      if (entry.retireAt && entry.retireAt <= now)
        await ctx.db.patch(entry._id, { state: 'retired' });
      else await ctx.db.patch(entry._id, { state: 'pending', attempts: 0, nextAttemptAt: now });
    }
    const pending = await ctx.db
      .query('calendarEntries')
      .withIndex('due', (q) => q.eq('state', 'pending').lte('nextAttemptAt', now))
      .take(100);
    for (const entry of pending) {
      const connection = await ctx.db.get(entry.connectionId);
      if (connection?.state !== 'connected' || (entry.desired && !calendarWritesAllowed())) {
        await ctx.db.patch(entry._id, { nextAttemptAt: now + RECONCILE_MS });
        continue;
      }
      const scheduled = entry.scheduledJob ? await ctx.db.system.get(entry.scheduledJob) : null;
      if (scheduled && ['pending', 'inProgress'].includes(scheduled.state.kind)) continue;
      const scheduledJob = await ctx.scheduler.runAfter(0, delivery, { id: entry._id });
      await ctx.db.patch(entry._id, { scheduledJob, lease: undefined });
    }
  },
});
