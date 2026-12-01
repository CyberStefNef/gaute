import { socialPushText } from './pushText';
import { eventMembership } from './eventPolicy';
import { ConvexError } from 'convex/values';
import { makeFunctionReference } from 'convex/server';
import type { MutationCtx, QueryCtx } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import { canReadSocialInbox } from './socialInboxPolicy';
import { personForSession } from './personIdentity';
import { components } from './_generated/api';
export const defaultNotificationPreferences = {
  alerts: { invitations: true, reminders: true, checkIns: false, cheers: true },
  quiet: { enabled: false, startsMinute: 22 * 60, endsMinute: 9 * 60, timeZone: 'Europe/Oslo' },
};
type Preferences = Pick<Doc<'socialNotificationPreferences'>, 'alerts' | 'quiet'>;
export function isQuiet(quiet: Preferences['quiet'], at = Date.now()) {
  if (!quiet.enabled) return false;
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: quiet.timeZone,
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(at);
  const time =
    Number(parts.find((p) => p.type === 'hour')?.value) * 60 +
    Number(parts.find((p) => p.type === 'minute')?.value);
  return (
    quiet.startsMinute === quiet.endsMinute ||
    (quiet.startsMinute < quiet.endsMinute
      ? time >= quiet.startsMinute && time < quiet.endsMinute
      : time >= quiet.startsMinute || time < quiet.endsMinute)
  );
}
export async function saveNotificationPreferences(
  ctx: MutationCtx,
  ownerId: Id<'people'>,
  value: Preferences,
) {
  if (
    ![value.quiet.startsMinute, value.quiet.endsMinute].every(
      (n) => Number.isInteger(n) && n >= 0 && n < 1440,
    ) ||
    value.quiet.timeZone.length > 100
  )
    throw new ConvexError('Choose valid quiet hours and timezone.');
  try {
    new Intl.DateTimeFormat('en', { timeZone: value.quiet.timeZone }).format();
  } catch {
    throw new ConvexError('Choose a valid timezone.');
  }
  const old = await ctx.db
    .query('socialNotificationPreferences')
    .withIndex('owner', (q) => q.eq('ownerId', ownerId))
    .unique();
  if (old) await ctx.db.patch(old._id, { ...value, updatedAt: Date.now() });
  else
    await ctx.db.insert('socialNotificationPreferences', {
      ownerId,
      ...value,
      updatedAt: Date.now(),
    });
}
export async function registerSocialDevice(
  ctx: MutationCtx,
  ownerId: Id<'people'>,
  actor: { sessionId: string; userId: string },
  token: string,
  language: string,
  enabled: boolean,
) {
  if (
    !/^(?:ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{10,200}\]$/.test(token) ||
    !['en', 'nb'].includes(language)
  )
    throw new ConvexError('Notification registration unavailable.');
  const other = await ctx.db
    .query('socialDevices')
    .withIndex('token', (q) => q.eq('token', token))
    .take(21);
  // A shared physical device cannot retain a previous profile's notification
  // subscription after an explicit switch. Tokens never grant profile access.
  for (const row of other)
    if (row.ownerId !== ownerId || row.sessionId !== actor.sessionId)
      await ctx.db.patch(row._id, { enabled: false });
  const sessions = await ctx.db
      .query('socialDevices')
      .withIndex('session', (q) => q.eq('sessionId', actor.sessionId))
      .take(21),
    own = sessions.find((row) => row.ownerId === ownerId);
  if (
    !own &&
    (
      await ctx.db
        .query('socialDevices')
        .withIndex('owner', (q) => q.eq('ownerId', ownerId))
        .take(21)
    ).length >= 20
  )
    throw new ConvexError('Review registered notification devices first.');
  const data = {
    ownerId,
    sessionId: actor.sessionId,
    authUserId: actor.userId,
    token,
    language,
    registrationRevision: (own?.registrationRevision ?? 0) + 1,
    enabled,
    updatedAt: Date.now(),
  };
  const deviceId = own?._id ?? (await ctx.db.insert('socialDevices', data));
  if (own) await ctx.db.patch(own._id, data);
  const registration = await ctx.db
    .query('socialPushTokens')
    .withIndex('token', (q) => q.eq('token', token))
    .unique();
  if (registration) await ctx.db.patch(registration._id, { deviceId, ownerId });
  else await ctx.db.insert('socialPushTokens', { token, deviceId, ownerId });
}
// Idempotent across a lost reply: replaying onboarding must not overwrite a
// later category choice. Ordinary token registration also preserves this marker.
export async function enableAllSocialNotifications(
  ctx: MutationCtx,
  ownerId: Id<'people'>,
  actor: { sessionId: string; userId: string },
  token: string,
  language: string,
) {
  const devices = await ctx.db
    .query('socialDevices')
    .withIndex('session', (q) => q.eq('sessionId', actor.sessionId))
    .take(21);
  const own = devices.find((device) => device.ownerId === ownerId);
  await registerSocialDevice(
    ctx,
    ownerId,
    actor,
    token,
    language,
    own?.allAlertsChosen ? own.enabled : true,
  );
  if (own?.allAlertsChosen) return;
  const prefs = await ctx.db
    .query('socialNotificationPreferences')
    .withIndex('owner', (q) => q.eq('ownerId', ownerId))
    .unique();
  await saveNotificationPreferences(ctx, ownerId, {
    alerts: { invitations: true, reminders: true, checkIns: true, cheers: true },
    quiet: prefs?.quiet ?? defaultNotificationPreferences.quiet,
  });
  const device =
    own ??
    (
      await ctx.db
        .query('socialDevices')
        .withIndex('session', (q) => q.eq('sessionId', actor.sessionId))
        .take(21)
    ).find((row) => row.ownerId === ownerId)!;
  await ctx.db.patch(device._id, { allAlertsChosen: true });
}
const deliverRef = makeFunctionReference<'action'>('socialPushDelivery:deliver');
export async function queueSocialPush(ctx: MutationCtx, inboxId: Id<'socialInbox'>) {
  const row = await ctx.db.get(inboxId);
  if (!row) return;
  const devices = await ctx.db
    .query('socialDevices')
    .withIndex('owner', (q) => q.eq('ownerId', row.recipientId))
    .take(21);
  for (const device of devices) {
    if (!device.enabled) continue;
    const old = await ctx.db
      .query('socialPushJobs')
      .withIndex('deviceInbox', (q) => q.eq('deviceId', device._id).eq('inboxId', inboxId))
      .unique();
    if (old) continue;
    const expiresAt = row.kind === 'check-in' ? row.createdAt + 5 * 60000 : row.createdAt + 3600000;
    if (expiresAt <= Date.now()) continue;
    const id = await ctx.db.insert('socialPushJobs', {
      ownerId: row.recipientId,
      deviceId: device._id,
      inboxId,
      attempts: 0,
      nextAt: Date.now(),
      expiresAt,
    });
    await ctx.scheduler.runAfter(0, deliverRef, { id });
  }
}
export async function insertSocialInbox(
  ctx: MutationCtx,
  input: Omit<Doc<'socialInbox'>, '_id' | '_creationTime'>,
) {
  const old = await ctx.db
    .query('socialInbox')
    .withIndex('source', (q) =>
      q.eq('recipientId', input.recipientId).eq('sourceKey', input.sourceKey),
    )
    .unique();
  if (old) return old._id;
  const id = await ctx.db.insert('socialInbox', input);
  await queueSocialPush(ctx, id);
  return id;
}
export async function currentSocialPush(
  ctx: QueryCtx | MutationCtx,
  id: Id<'socialPushJobs'>,
  checkSession?: (device: Doc<'socialDevices'>) => Promise<boolean>,
) {
  const job = await ctx.db.get(id);
  if (!job || job.expiresAt <= Date.now() || job.attempts >= 6) return null;
  const device = await ctx.db.get(job.deviceId),
    inbox = await ctx.db.get(job.inboxId);
  if (
    !device?.enabled ||
    device.ownerId !== job.ownerId ||
    !inbox ||
    inbox.readAt !== undefined ||
    !(await canReadSocialInbox(ctx, job.ownerId, inbox))
  )
    return null;
  const registration = await ctx.db
    .query('socialPushTokens')
    .withIndex('token', (q) => q.eq('token', device.token))
    .unique();
  if (registration?.deviceId !== device._id || registration.ownerId !== device.ownerId) return null;
  const preferences =
    (await ctx.db
      .query('socialNotificationPreferences')
      .withIndex('owner', (q) => q.eq('ownerId', job.ownerId))
      .unique()) ?? defaultNotificationPreferences;
  const category =
    inbox.kind === 'check-in'
      ? 'checkIns'
      : inbox.kind === 'event-reminder'
        ? 'reminders'
        : inbox.kind === 'cheer'
          ? 'cheers'
          : 'invitations';
  if (!(preferences.alerts[category] ?? true) || isQuiet(preferences.quiet)) return null;
  if (
    inbox.eventId &&
    inbox.eventRevision !== undefined &&
    (await ctx.db.get(inbox.eventId))?.revision !== inbox.eventRevision &&
    !['event-response', 'event-reminder'].includes(inbox.kind)
  )
    return null;
  if (inbox.kind === 'check-in') {
    const visit = inbox.visitId ? await ctx.db.get(inbox.visitId) : null;
    if (
      !visit ||
      Date.now() - visit.occurredAt > 5 * 60000 ||
      visit.endedAt !== undefined ||
      visit.night.expiresAt <= Date.now()
    )
      return null;
  }
  const valid = checkSession
    ? await checkSession(device)
    : await (async () => {
        const live = await ctx.runQuery(components.betterAuth.adapter.findOne, {
          model: 'session',
          where: [
            { field: '_id', value: device.sessionId },
            { field: 'userId', value: device.authUserId },
          ],
        });
        return Boolean(
          live &&
          live.expiresAt > Date.now() &&
          (await personForSession(ctx, device.authUserId, device.sessionId)) === device.ownerId,
        );
      })();
  if (!valid) return null;
  // Receipts belong to the original submission, even if this device has since
  // registered another token. Legacy tickets without that binding cannot
  // safely unregister any current registration.
  if (
    job.ticketId &&
    (job.submittedToken === undefined || job.submittedRegistrationRevision === undefined)
  )
    return null;
  // Resolve display fields only after all current permission/session checks.
  const actor = await ctx.db.get(inbox.actorId);
  const visit = inbox.visitId ? await ctx.db.get(inbox.visitId) : null;
  const event = inbox.eventId ? await ctx.db.get(inbox.eventId) : null;
  const venue = event?.venueId
    ? await ctx.db
        .query('venues')
        .withIndex('key', (q) => q.eq('key', event.venueId!))
        .unique()
    : null;
  const member =
    event && inbox.kind === 'event-response'
      ? await eventMembership(ctx, event._id, inbox.actorId)
      : null;
  return {
    notification: socialPushText(
      {
        kind: inbox.kind,
        actor: actor?.displayName ?? '',
        venue: visit?.venueName ?? venue?.name,
        event: event ?? undefined,
        response: member?.response,
      },
      device.language,
    ),
    token: job.ticketId ? job.submittedToken! : device.token,
    registrationRevision: job.ticketId
      ? job.submittedRegistrationRevision!
      : (device.registrationRevision ?? 0),
    language: device.language,
    expiresAt: job.expiresAt,
    ticketId: job.ticketId,
  };
}

export async function mergeNotificationPreferences(
  ctx: MutationCtx,
  source: Id<'people'>,
  target: Id<'people'>,
) {
  const [a, b] = await Promise.all(
    [source, target].map((owner) =>
      ctx.db
        .query('socialNotificationPreferences')
        .withIndex('owner', (q) => q.eq('ownerId', owner))
        .unique(),
    ),
  );
  const x = a ?? defaultNotificationPreferences,
    y = b ?? defaultNotificationPreferences;
  const alerts = {
    invitations: x.alerts.invitations && y.alerts.invitations,
    reminders: x.alerts.reminders && y.alerts.reminders,
    checkIns: x.alerts.checkIns && y.alerts.checkIns,
    cheers: (x.alerts.cheers ?? true) && (y.alerts.cheers ?? true),
  };
  const same = JSON.stringify(x.quiet) === JSON.stringify(y.quiet);
  const quiet =
    x.quiet.enabled && y.quiet.enabled && !same
      ? { ...y.quiet, enabled: true, endsMinute: y.quiet.startsMinute }
      : x.quiet.enabled
        ? x.quiet
        : y.quiet;
  await saveNotificationPreferences(ctx, target, { alerts, quiet });
}
