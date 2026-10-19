import {
  Expo,
  type ExpoPushMessage,
  type ExpoPushTicket,
  type ExpoPushReceipt,
} from 'expo-server-sdk';
import type { SQLDatabase } from './database';
import type { GroupNotification } from '../../src/lib/shared-protocol';

export const validPushToken = (token: unknown): token is string => Expo.isExpoPushToken(token);

export function pushMessage(event: GroupNotification, groupId: string, language: string) {
  const nb = language === 'nb',
    invite = event.kind === 'come-here';
  return {
    title: invite ? (nb ? 'Kom hit!' : 'Come here!') : nb ? 'Ny innsjekking' : 'Group check-in',
    body: nb
      ? `${event.memberName} ${invite ? 'vil møte deg på' : 'har sjekket inn på'} ${event.venueName}.`
      : `${event.memberName} ${invite ? 'wants you to join them at' : 'checked in at'} ${event.venueName}.`,
    data: { groupId, notificationId: event.id, venueId: event.venueId },
    sound: 'default',
    channelId: 'group-activity',
    ttl: 3600,
  };
}
type Delivery = {
  id: string;
  queue_id: string;
  member_id: string;
  token: string;
  payload: string;
  attempts: number;
  ticket_id: string | null;
};
type PushClient = Pick<Expo, 'sendPushNotificationsAsync' | 'getPushNotificationReceiptsAsync'>;

// A durable outbox is written in the same CAS transaction as the check-in.
// Leases prevent concurrent workers from sending the same pending delivery.
export async function deliverPush(db: SQLDatabase, expo: PushClient, now = Date.now()) {
  await db.prepare('DELETE FROM push_deliveries WHERE expires_at<=?').bind(now).run();
  const due = await db
    .prepare(
      'SELECT * FROM push_deliveries WHERE next_attempt_at<=? AND lease_until<=? ORDER BY next_attempt_at LIMIT 50',
    )
    .bind(now, now)
    .all<Delivery>();
  const claimed: Delivery[] = [];
  for (const job of due.results) {
    const claim = await db
      .prepare(
        'UPDATE push_deliveries SET lease_until=? WHERE id=? AND lease_until<=? AND next_attempt_at<=?',
      )
      .bind(now + 120000, job.id, now, now)
      .run();
    if (!claim.meta.changes) continue;
    try {
      // A disabled subscription also cancels deliveries that have not yet left the server.
      const subscription = await db
        .prepare(
          "SELECT s.token FROM push_subscriptions s JOIN shared_queues q ON q.id=s.queue_id WHERE s.queue_id=? AND s.member_id=? AND s.token=? AND EXISTS(SELECT 1 FROM json_each(q.metadata,'$.members') m WHERE json_extract(m.value,'$.id')=s.member_id)",
        )
        .bind(job.queue_id, job.member_id, job.token)
        .first();
      if (!subscription) {
        await remove(job.id);
        continue;
      }
      claimed.push(job);
    } catch {
      await retry(job);
    }
  }
  // The worker claims at most 50 jobs, below both Expo batch limits. Ticket
  // order follows message order; receipts are matched by their persisted ID.
  const sends = claimed.filter((job) => !job.ticket_id);
  const receipts = claimed.filter((job) => job.ticket_id);
  await Promise.all([
    batch(sends, async () =>
      expo.sendPushNotificationsAsync(
        sends.map((job) => ({ ...JSON.parse(job.payload), to: job.token }) as ExpoPushMessage),
      ),
    ),
    batch(receipts, async () => {
      const results = await expo.getPushNotificationReceiptsAsync(
        receipts.map((job) => job.ticket_id!),
      );
      return receipts.map((job) => results[job.ticket_id!]);
    }),
  ]);
  async function batch(
    jobs: Delivery[],
    request: () => Promise<(ExpoPushTicket | ExpoPushReceipt | undefined)[]>,
  ) {
    if (!jobs.length) return;
    let results: (ExpoPushTicket | ExpoPushReceipt | undefined)[];
    try {
      results = await request();
    } catch {
      await Promise.all(jobs.map(retry));
      return;
    }
    for (const [index, job] of jobs.entries()) {
      const ticket = results[index];
      const receipt = !!job.ticket_id;
      try {
        if (ticket?.status === 'error' && ticket.details?.error === 'DeviceNotRegistered') {
          await db.batch([
            db.prepare('DELETE FROM push_subscriptions WHERE token=?').bind(job.token),
            db.prepare('DELETE FROM push_deliveries WHERE token=?').bind(job.token),
          ]);
          continue;
        }
        if (ticket?.status === 'ok') {
          if (receipt) await remove(job.id);
          else if ('id' in ticket)
            await db
              .prepare(
                'UPDATE push_deliveries SET ticket_id=?,next_attempt_at=?,expires_at=?,lease_until=0 WHERE id=?',
              )
              .bind(ticket.id, now + 900000, now + 86400000, job.id)
              .run();
          else throw new Error('Missing push ticket');
        } else if (ticket?.status === 'error' && ticket.details?.error !== 'MessageRateExceeded') {
          // Invalid credentials/payloads require operator attention, never log tokens or content.
          console.error('Push delivery rejected:', ticket.details?.error || 'unknown error');
          await remove(job.id);
        } else throw new Error('Push receipt pending');
      } catch {
        await retry(job);
      }
    }
  }
  async function retry(job: Delivery) {
    await db
      .prepare(
        'UPDATE push_deliveries SET attempts=attempts+1,next_attempt_at=?,lease_until=0 WHERE id=?',
      )
      .bind(now + Math.min(900000, 15000 * 2 ** Math.min(job.attempts, 6)), job.id)
      .run();
  }
  async function remove(id: string) {
    await db.prepare('DELETE FROM push_deliveries WHERE id=?').bind(id).run();
  }
}
