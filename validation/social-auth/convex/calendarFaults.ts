import { makeFunctionReference } from 'convex/server';
import { v } from 'convex/values';
import { internalMutation, internalQuery } from './functions';
import { CalendarSync } from '../../../convex/calendarSync';

const args = { id: v.id('calendarEntries') };
const projection = (title: string) => ({
  title,
  url: 'https://gaute.beer/event/proof',
  when: { kind: 'date' as const, date: '2026-11-13', timeZone: 'Europe/Oslo' },
});
export const seed = internalMutation({
  args: { title: v.string(), delay: v.optional(v.number()) },
  handler: async (ctx, input) => {
    const sync = new CalendarSync(ctx);
    const connectionId = await sync.register({
      ownerId: crypto.randomUUID(),
      provider: 'google',
      calendarId: 'isolated-app-created',
      credential: 'synthetic-proof-credential',
    });
    const id = await sync.setDesired({
      connectionId,
      eventKey: 'proof',
      revision: 1,
      projection: projection(input.title),
    });
    const entry = (await ctx.db.get(id))!;
    if (entry.scheduledJob) await ctx.scheduler.cancel(entry.scheduledJob);
    const scheduledJob = await ctx.scheduler.runAfter(
      input.delay ?? 0,
      makeFunctionReference<'action'>('calendarDelivery:deliver'),
      { id },
    );
    await ctx.db.patch(id, { scheduledJob, nextAttemptAt: Date.now() + (input.delay ?? 0) });
    return id;
  },
});
export const change = internalMutation({
  args: {
    ...args,
    title: v.optional(v.string()),
    visible: v.optional(v.boolean()),
    cancelled: v.optional(v.boolean()),
  },
  handler: async (ctx, input) => {
    const entry = (await ctx.db.get(input.id))!;
    return new CalendarSync(ctx).setDesired({
      connectionId: entry.connectionId,
      eventKey: 'proof',
      revision: entry.revision + 1,
      projection:
        input.visible === false || input.cancelled === true
          ? null
          : projection(input.title ?? entry.desired!.title),
    });
  },
});
export const connection = internalMutation({
  args: { ...args, connected: v.boolean() },
  handler: async (ctx, input) => {
    const entry = (await ctx.db.get(input.id))!,
      conn = (await ctx.db.get(entry.connectionId))!;
    if (!input.connected) await new CalendarSync(ctx).disconnect(conn.ownerId, conn._id);
    else {
      if (conn.state === 'disconnected')
        await ctx.db.patch(conn._id, {
          state: 'needsReconnect',
          credential: 'synthetic-proof-credential',
        });
      // Restoring an explicitly destroyed synthetic credential is fixture-only.
      await new CalendarSync(ctx).register({
        ownerId: conn.ownerId,
        provider: conn.provider,
        calendarId: conn.calendarId,
        credential: 'synthetic-proof-credential',
        connectionId: conn._id,
      });
    }
  },
});
export const inspect = internalQuery({
  args,
  handler: async (ctx, { id }) => {
    const entry = await ctx.db.get(id);
    if (!entry) return null;
    const connection = (await ctx.db.get(entry.connectionId))!;
    return {
      ...entry,
      connection: { state: connection.state, generation: connection.generation },
      scheduledState: entry.scheduledJob
        ? (await ctx.db.system.get(entry.scheduledJob))?.state.kind
        : null,
    };
  },
});
export const fault = internalMutation({
  args: {
    ...args,
    expireLease: v.optional(v.boolean()),
    reconcile: v.optional(v.boolean()),
    dueNow: v.optional(v.boolean()),
    reconcileDue: v.optional(v.boolean()),
  },
  handler: async (ctx, input) => {
    const entry = (await ctx.db.get(input.id))!;
    if (input.dueNow && entry.lease) return;
    if (
      entry.scheduledJob &&
      !entry.lease &&
      (await ctx.db.system.get(entry.scheduledJob))?.state.kind === 'pending'
    )
      await ctx.scheduler.cancel(entry.scheduledJob);
    await ctx.db.patch(entry._id, {
      ...(input.reconcileDue ? { reconcileAt: 0 } : {}),
      ...(input.expireLease && entry.lease ? { lease: { ...entry.lease, expiresAt: 0 } } : {}),
      ...(input.reconcile ? { state: 'pending' as const, attempts: 0 } : {}),
      ...(input.dueNow || input.expireLease || input.reconcile
        ? { nextAttemptAt: 0, scheduledJob: undefined }
        : {}),
    });
    await ctx.scheduler.runAfter(0, makeFunctionReference<'mutation'>('calendarSync:recover'), {});
  },
});
