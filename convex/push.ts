import { v } from 'convex/values';
import { internalMutation, internalQuery } from './_generated/server';
import { groupPrivacyPolicy } from './groupPrivacyPolicy';
import { internal } from './_generated/api';
import type { QueryCtx } from './_generated/server';
import type { Doc } from './_generated/dataModel';

async function available(ctx: QueryCtx, job: Doc<'pushDeliveries'>) {
  if (job.expiresAt <= Date.now() || job.token.length > 512) return false;
  const group = await ctx.db.get(job.groupId);
  if (
    !group ||
    group.metadata.deletion ||
    group.metadata.eveningClosedAt ||
    (group.metadata.eveningNight?.expiresAt !== undefined &&
      group.metadata.eveningNight.expiresAt <= Date.now()) ||
    (job.eveningRevision ?? 1) !== (group.metadata.eveningRevision ?? 1)
  )
    return false;
  const recipient = await ctx.db
    .query('members')
    .withIndex('groupKey', (q) => q.eq('groupId', job.groupId).eq('key', job.memberId))
    .unique();
  const sender = await ctx.db
    .query('members')
    .withIndex('groupKey', (q) => q.eq('groupId', job.groupId).eq('key', job.event.memberId))
    .unique();
  if (
    !recipient ||
    !sender ||
    recipient.value.suspended ||
    recipient.value.pushConsent?.enabled === false ||
    sender.value.suspended ||
    recipient.value.leftTonight ||
    sender.value.leftTonight ||
    (recipient.value.participationRevision ?? 1) !== (job.participationRevision ?? 1) ||
    (sender.value.participationRevision ?? 1) !== (job.actorParticipationRevision ?? 1) ||
    recipient.value.blockedMemberIds?.includes(sender.key) ||
    sender.value.blockedMemberIds?.includes(recipient.key)
  )
    return false;
  const event = await ctx.db
    .query('notifications')
    .withIndex('groupKey', (q) => q.eq('groupId', job.groupId).eq('key', job.event.id))
    .unique();
  if (!event?.value.recipientIds.includes(job.memberId)) return false;
  const privacy = await groupPrivacyPolicy(ctx, job.groupId, job.memberId);
  return privacy.field(job.event.memberId, 'notification:' + job.event.id);
}

const args = { id: v.id('pushDeliveries') };
async function subscribed(ctx: QueryCtx, job: Doc<'pushDeliveries'>) {
  const subscriptions = await ctx.db
    .query('pushSubscriptions')
    .withIndex('member', (q) => q.eq('groupId', job.groupId).eq('memberId', job.memberId))
    .collect();
  return subscriptions.some((subscription) => subscription.token === job.token);
}
export const pending = internalQuery({
  args,
  handler: async (ctx, { id }) => {
    if (process.env.GAUTE_RESTORE_MODE === '1') return null;
    const job = await ctx.db.get(id);
    if (!job || !(await available(ctx, job))) return null;
    return (await subscribed(ctx, job)) ? job : null;
  },
});

// A scheduled action can be retried or recovered while its previous invocation
// is still alive. Claim transactionally before external I/O and fence callbacks
// so an older invocation cannot overwrite the newer receipt or retry schedule.
export const claim = internalMutation({
  args,
  handler: async (ctx, { id }) => {
    const job = await ctx.db.get(id);
    if (!job) return null;
    if (!(await available(ctx, job)) || !(await subscribed(ctx, job))) {
      await ctx.db.delete(id);
      return null;
    }
    const now = Date.now();
    if (job.nextAttemptAt > now || (job.leaseUntil ?? 0) > now) return null;
    const deliveryAttempt = crypto.randomUUID(),
      leaseUntil = now + 60000;
    await ctx.db.patch(id, { deliveryAttempt, leaseUntil });
    const group = (await ctx.db.get(job.groupId))!;
    const sender = await ctx.db
      .query('members')
      .withIndex('groupKey', (q) => q.eq('groupId', job.groupId).eq('key', job.event.memberId))
      .unique();
    const event = await ctx.db
      .query('notifications')
      .withIndex('groupKey', (q) => q.eq('groupId', job.groupId).eq('key', job.event.id))
      .unique();
    const venue = await ctx.db
      .query('venues')
      .withIndex('key', (q) => q.eq('key', event!.value.venueId))
      .unique();
    return {
      ...job,
      deliveryAttempt,
      leaseUntil,
      groupName: group.metadata.name,
      event: {
        ...event!.value,
        memberName: sender!.value.name,
        venueName: venue?.name ?? event!.value.venueName,
      },
    };
  },
});
export const finish = internalMutation({
  args: {
    ...args,
    ticketId: v.optional(v.string()),
    retry: v.optional(v.boolean()),
    unregister: v.optional(v.boolean()),
    attempt: v.optional(v.string()),
  },
  handler: async (ctx, input) => {
    const job = await ctx.db.get(input.id);
    if (!job) return;
    if (input.attempt !== job.deliveryAttempt) return;
    // Older deployments can finish an unclaimed job. Replaying an accepted
    // ticket must still preserve its original receipt delay and schedule.
    if (input.ticketId && input.ticketId === job.ticketId) return;
    if (input.unregister) {
      const subscriptions = await ctx.db
        .query('pushSubscriptions')
        .withIndex('member', (q) => q.eq('groupId', job.groupId).eq('memberId', job.memberId))
        .collect();
      for (const s of subscriptions) if (s.token === job.token) await ctx.db.delete(s._id);
    }
    if (!(await available(ctx, job)) || !(await subscribed(ctx, job))) {
      await ctx.db.delete(job._id);
      return;
    }
    if (input.ticketId) {
      const scheduledJob = await ctx.scheduler.runAfter(900000, internal.pushDelivery.deliver, {
        id: job._id,
      });
      await ctx.db.patch(job._id, {
        ticketId: input.ticketId,
        expiresAt: Date.now() + 86400000,
        nextAttemptAt: Date.now() + 900000,
        scheduledJob,
        deliveryAttempt: undefined,
        leaseUntil: undefined,
      });
    } else if (input.retry && job.attempts < 8 && job.expiresAt > Date.now()) {
      const delay = Math.min(300000, 1000 * 2 ** job.attempts);
      const scheduledJob = await ctx.scheduler.runAfter(delay, internal.pushDelivery.deliver, {
        id: job._id,
      });
      await ctx.db.patch(job._id, {
        attempts: job.attempts + 1,
        nextAttemptAt: Date.now() + delay,
        scheduledJob,
        deliveryAttempt: undefined,
        leaseUntil: undefined,
      });
    } else await ctx.db.delete(job._id);
  },
});

// Exports contain the durable delivery records, while Convex scheduled-function
// state is outside the export. Recreate only missing/failed schedules, preserving
// receipt delays. This also recovers jobs whose action exhausted platform retries.
export const recover = internalMutation({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, { cursor }) => {
    if (process.env.GAUTE_RESTORE_MODE === '1') return;
    const page = await ctx.db.query('pushDeliveries').paginate({
      cursor: cursor ?? null,
      numItems: 100,
      maximumRowsRead: 100,
      maximumBytesRead: 1024 * 1024,
    });
    for (const job of page.page) {
      if (!(await available(ctx, job)) || !(await subscribed(ctx, job))) {
        await ctx.db.delete(job._id);
        continue;
      }
      const scheduled = job.scheduledJob ? await ctx.db.system.get(job.scheduledJob) : null;
      if (
        scheduled &&
        (scheduled.state.kind === 'pending' || scheduled.state.kind === 'inProgress')
      )
        continue;
      const scheduledJob = await ctx.scheduler.runAfter(
        Math.max(0, Math.max(job.nextAttemptAt, job.leaseUntil ?? 0) - Date.now()),
        internal.pushDelivery.deliver,
        { id: job._id },
      );
      await ctx.db.patch(job._id, { scheduledJob });
    }
    if (!page.isDone)
      await ctx.scheduler.runAfter(0, internal.push.recover, { cursor: page.continueCursor });
  },
});
