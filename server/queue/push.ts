import type { SQLDatabase } from './database';
import type { GroupNotification } from '../../src/lib/shared-protocol';

export const validPushToken = (token: unknown): token is string =>
  typeof token === 'string' && /^(Exponent|Expo)PushToken\[[A-Za-z0-9_-]{10,200}\]$/.test(token);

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
type Ticket = { status?: string; id?: string; details?: { error?: string } };

// A durable outbox is written in the same CAS transaction as the check-in.
// Leases prevent concurrent workers from sending the same pending delivery.
export async function deliverPush(
  db: SQLDatabase,
  send: typeof fetch = fetch,
  accessToken?: string,
  now = Date.now(),
) {
  await db.prepare('DELETE FROM push_deliveries WHERE expires_at<=?').bind(now).run();
  const due = await db
    .prepare(
      'SELECT * FROM push_deliveries WHERE next_attempt_at<=? AND lease_until<=? ORDER BY next_attempt_at LIMIT 50',
    )
    .bind(now, now)
    .all<Delivery>();
  for (const job of due.results) {
    const claim = await db
      .prepare('UPDATE push_deliveries SET lease_until=? WHERE id=? AND lease_until<=?')
      .bind(now + 60000, job.id, now)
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
      const receipt = !!job.ticket_id;
      const response = await send(
        'https://exp.host/--/api/v2/push/' + (receipt ? 'getReceipts' : 'send'),
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(accessToken ? { Authorization: 'Bearer ' + accessToken } : {}),
          },
          body: JSON.stringify(
            receipt ? { ids: [job.ticket_id] } : { ...JSON.parse(job.payload), to: job.token },
          ),
          signal: AbortSignal.timeout(10000),
        },
      );
      if (!response.ok) throw new Error('Push service unavailable');
      const result = (await response.json()) as { data?: Ticket | Record<string, Ticket> };
      const ticket = (
        receipt
          ? (result.data as Record<string, Ticket> | undefined)?.[job.ticket_id!]
          : result.data
      ) as Ticket | undefined;
      if (ticket?.details?.error === 'DeviceNotRegistered') {
        await db.batch([
          db.prepare('DELETE FROM push_subscriptions WHERE token=?').bind(job.token),
          db.prepare('DELETE FROM push_deliveries WHERE token=?').bind(job.token),
        ]);
        continue;
      }
      if (ticket?.status === 'ok') {
        if (receipt) await remove(job.id);
        else if (ticket.id)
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
      await db
        .prepare(
          'UPDATE push_deliveries SET attempts=attempts+1,next_attempt_at=?,lease_until=0 WHERE id=?',
        )
        .bind(now + Math.min(900000, 15000 * 2 ** Math.min(job.attempts, 6)), job.id)
        .run();
    }
  }
  async function remove(id: string) {
    await db.prepare('DELETE FROM push_deliveries WHERE id=?').bind(id).run();
  }
}
