import { v } from 'convex/values';
import { makeFunctionReference } from 'convex/server';
import { query, internalMutation } from './_generated/server';
import { ownerMutation as mutation } from './ownerMutation';
import { currentPerson } from './people';
import { identityActor } from './identityModel';
import { notificationAlerts, notificationQuiet } from './socialNotificationSchema';
import {
  defaultNotificationPreferences,
  registerSocialDevice,
  enableAllSocialNotifications,
  saveNotificationPreferences,
  currentSocialPush,
} from './socialNotificationModel';
export const preference = query({
  args: {},
  handler: async (ctx) => {
    const person = await currentPerson(ctx),
      actor = await identityActor(ctx),
      prefs = await ctx.db
        .query('socialNotificationPreferences')
        .withIndex('owner', (q) => q.eq('ownerId', person._id))
        .unique();
    const devices = await ctx.db
      .query('socialDevices')
      .withIndex('session', (q) => q.eq('sessionId', actor.sessionId))
      .take(21);
    return {
      alerts: prefs?.alerts ?? defaultNotificationPreferences.alerts,
      quiet: prefs?.quiet ?? defaultNotificationPreferences.quiet,
      deviceEnabled: devices.some((d) => d.ownerId === person._id && d.enabled),
      available: true,
    };
  },
});
export const save = mutation({
  args: { alerts: notificationAlerts, quiet: notificationQuiet },
  handler: async (ctx, input) =>
    saveNotificationPreferences(ctx, (await currentPerson(ctx))._id, input),
});
export const register = mutation({
  args: { token: v.string(), language: v.string() },
  handler: async (ctx, args) => {
    const person = await currentPerson(ctx);
    await registerSocialDevice(
      ctx,
      person._id,
      await identityActor(ctx),
      args.token,
      args.language,
      true,
    );
  },
});
// The first-launch choice opts into every category atomically with registration.
// Existing quiet hours remain in effect. Token refresh uses register, not this.
export const enableAll = mutation({
  args: { token: v.string(), language: v.string() },
  handler: async (ctx, { token, language }) => {
    await enableAllSocialNotifications(
      ctx,
      (await currentPerson(ctx))._id,
      await identityActor(ctx),
      token,
      language,
    );
  },
});
export const disable = mutation({
  args: {},
  handler: async (ctx) => {
    const person = await currentPerson(ctx),
      actor = await identityActor(ctx);
    const rows = await ctx.db
      .query('socialDevices')
      .withIndex('session', (q) => q.eq('sessionId', actor.sessionId))
      .take(21);
    for (const row of rows)
      if (row.ownerId === person._id) await ctx.db.patch(row._id, { enabled: false });
  },
});
export const claim = internalMutation({
  args: { id: v.id('socialPushJobs') },
  handler: async (ctx, { id }) => {
    const job = await ctx.db.get(id);
    if (!job || job.nextAt > Date.now() || (job.leaseUntil ?? 0) > Date.now()) return null;
    const current = await currentSocialPush(ctx, id);
    if (!current) {
      await ctx.db.delete(id);
      return null;
    }
    await ctx.db.patch(id, { leaseUntil: Date.now() + 60000, attempts: job.attempts + 1 });
    return { ...current, attempt: job.attempts + 1 };
  },
});
export const finish = internalMutation({
  args: {
    id: v.id('socialPushJobs'),
    attempt: v.number(),
    token: v.string(),
    registrationRevision: v.number(),
    retry: v.optional(v.boolean()),
    ticketId: v.optional(v.string()),
    unregister: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.id);
    if (!row || row.attempts !== args.attempt) return;
    if (args.unregister) {
      const device = await ctx.db.get(row.deviceId);
      if (
        device?.ownerId === row.ownerId &&
        device.token === args.token &&
        (device.registrationRevision ?? 0) === args.registrationRevision
      )
        await ctx.db.patch(device._id, { enabled: false });
    }
    if ((args.retry || args.ticketId) && row.attempts < 6 && row.expiresAt > Date.now()) {
      const delay = args.ticketId ? 15000 : Math.min(60000, 2000 * 2 ** row.attempts);
      await ctx.db.patch(row._id, {
        leaseUntil: undefined,
        nextAt: Date.now() + delay,
        ...(args.ticketId
          ? {
              ticketId: args.ticketId,
              submittedToken: args.token,
              submittedRegistrationRevision: args.registrationRevision,
            }
          : {}),
      });
      await ctx.scheduler.runAfter(
        delay,
        makeFunctionReference<'action'>('socialPushDelivery:deliver'),
        { id: row._id },
      );
    } else await ctx.db.delete(row._id);
  },
});
export const recover = internalMutation({
  args: {},
  handler: async (ctx) => {
    if (process.env.GAUTE_RESTORE_MODE === '1') return;
    const rows = await ctx.db
      .query('socialPushJobs')
      .withIndex('due', (q) => q.lte('nextAt', Date.now()))
      .take(50);
    for (const row of rows) {
      if (row.expiresAt <= Date.now() || row.attempts >= 6) await ctx.db.delete(row._id);
      else if ((row.leaseUntil ?? 0) <= Date.now())
        await ctx.scheduler.runAfter(
          0,
          makeFunctionReference<'action'>('socialPushDelivery:deliver'),
          { id: row._id },
        );
    }
  },
});

export const devices = query({
  args: {},
  handler: async (ctx) => {
    const person = await currentPerson(ctx),
      actor = await identityActor(ctx),
      rows = await ctx.db
        .query('socialDevices')
        .withIndex('owner', (q) => q.eq('ownerId', person._id))
        .take(21),
      result = [];
    for (const row of rows) {
      const session = await ctx.db
        .query('personSessions')
        .withIndex('session', (q) => q.eq('sessionId', row.sessionId))
        .unique();
      result.push({
        id: row._id,
        label: session?.label ?? '',
        enabled: row.enabled,
        updatedAt: row.updatedAt,
        current: row.sessionId === actor.sessionId,
      });
    }
    return result;
  },
});
export const forget = mutation({
  args: { id: v.id('socialDevices') },
  handler: async (ctx, { id }) => {
    const person = await currentPerson(ctx),
      device = await ctx.db.get(id);
    if (!device || device.ownerId !== person._id)
      throw new Error('Notification device unavailable.');
    const registration = await ctx.db
      .query('socialPushTokens')
      .withIndex('token', (q) => q.eq('token', device.token))
      .unique();
    if (registration?.deviceId === id) await ctx.db.delete(registration._id);
    await ctx.db.delete(id);
  },
});
