import { invalidateCommunity } from './communityModel';
import { ConvexError } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import type { MutationCtx } from './_generated/server';
import { blocked, friendship } from './socialPolicy';
import { canReadEvent, eventMembership } from './eventPolicy';
export type PersonReportInput = {
  operationId: string;
  targetId: Id<'people'>;
  reason: 'abuse' | 'hate' | 'impersonation' | 'spam' | 'other';
  details: string;
  eventId?: Id<'privateEvents'>;
  /**
   * Set only by the server after confirming a public open evening's host:
   * what the reporter saw, kept as evidence for moderation.
   */
  publicEvening?: { city: string; nextStop: string };
};
export async function submitPersonReport(
  ctx: MutationCtx,
  person: Doc<'people'>,
  input: PersonReportInput,
) {
  if (
    !/^[A-Za-z\d_-]{1,80}$/.test(input.operationId) ||
    input.details.length > 1000 ||
    input.targetId === person._id
  )
    throw new ConvexError('Invalid report.');
  const scrub = (value: string) =>
    value
      .normalize('NFC')
      .trim()
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
      .replace(/https?:\/\/[^\s]+/gi, '[link removed]')
      .replace(/Bearer\s+[A-Za-z\d._~-]+/gi, '[credential removed]');
  const details = scrub(input.details);
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(
      JSON.stringify([input.targetId, input.reason, details, input.eventId ?? null]),
    ),
  );
  const inputHash = Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join(
    '',
  );
  const existing = await ctx.db
    .query('personReports')
    .withIndex('operation', (q) =>
      q.eq('reporterId', person._id).eq('operationId', input.operationId),
    )
    .unique();
  if (existing) {
    if (existing.inputHash !== inputHash)
      throw new ConvexError('Report operation was already used.');
    return existing._id;
  }
  const relation = await friendship(ctx, person._id, input.targetId);
  const isBlocked = await blocked(ctx, person._id, input.targetId);
  let permitted = Boolean(relation || isBlocked || input.publicEvening);
  let eventEvidence: { title: string; note: string } | undefined = input.publicEvening
    ? {
        title: scrub('Open evening in ' + input.publicEvening.city),
        note: scrub(input.publicEvening.nextStop),
      }
    : undefined;
  let mayCaptureName = relation?.state === 'accepted' && !isBlocked;
  if (input.eventId) {
    const event = await ctx.db.get(input.eventId),
      mine = await eventMembership(ctx, input.eventId, person._id);
    if (!event || !mine) throw new ConvexError('Report target unavailable.');
    const readable = await canReadEvent(ctx, event, person._id);
    if (input.targetId === event.ownerId) {
      // Former invitees may still report what they already saw, but receive no
      // new event data and cannot capture newly private text after removal.
      permitted = true;
      if (readable) eventEvidence = { title: scrub(event.title), note: scrub(event.note) };
      mayCaptureName ||= readable && !isBlocked;
    } else {
      const target = await eventMembership(ctx, input.eventId, input.targetId);
      if (
        !readable ||
        !target ||
        ['left', 'removed'].includes(target.state) ||
        (event.ownerId !== person._id &&
          (target.audienceConsent !== event.audienceRevision || isBlocked))
      )
        throw new ConvexError('Report target unavailable.');
      permitted = true;
      mayCaptureName ||= !isBlocked;
    }
  }
  const target = await ctx.db.get(input.targetId);
  if (!permitted || !target) throw new ConvexError('Report target unavailable.');
  const recent = await ctx.db
    .query('personReports')
    .withIndex('reporter', (q) =>
      q.eq('reporterId', person._id).gte('createdAt', Date.now() - 86_400_000),
    )
    .take(6);
  if (recent.length >= 5) throw new ConvexError('Report limit reached. Try again tomorrow.');
  return ctx.db.insert('personReports', {
    reporterId: person._id,
    targetId: input.targetId,
    operationId: input.operationId,
    inputHash,
    reason: input.reason,
    details,
    ...(input.eventId ? { eventId: input.eventId } : {}),
    ...(eventEvidence ? { eventEvidence } : {}),
    ...(mayCaptureName ? { nameEvidence: scrub(target.displayName) } : {}),
    createdAt: Date.now(),
    status: 'open',
  });
}
export async function resolvePersonReport(
  ctx: MutationCtx,
  id: Id<'personReports'>,
  resolution: 'dismiss' | 'suspend-sharing',
) {
  const report = await ctx.db.get(id);
  if (!report) throw Error('Report unavailable.');
  if (report.status === 'resolved') {
    if (report.resolution !== resolution) throw Error('Report was already resolved differently.');
    return;
  }
  if (resolution === 'suspend-sharing') {
    await invalidateCommunity(ctx);
    const person = await ctx.db.get(report.targetId);
    if (person && person.deletedAt === undefined) {
      await ctx.db.patch(person._id, {
        suspendedAt: Date.now(),
        publicCutoff: person.shareRevision,
        updatedAt: Date.now(),
      });
      for (const table of ['socialPresence', 'socialIntents'] as const) {
        const row = await ctx.db
          .query(table)
          .withIndex('owner', (q) => q.eq('ownerId', person._id))
          .unique();
        if (row) await ctx.db.delete(row._id);
      }
    }
  }
  await ctx.db.patch(id, { status: 'resolved', resolvedAt: Date.now(), resolution });
}
