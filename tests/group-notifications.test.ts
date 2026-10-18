import test from 'node:test';
import assert from 'node:assert/strict';
import { SQLiteDatabase } from '../server/hosted/sqlite';
import { SharedQueue } from '../server/queue/queue';
import { deliverPush } from '../server/queue/push';

const pushA = 'ExpoPushToken[aaaaaaaaaaaaaaaaaaaaaa]',
  pushB = 'ExpoPushToken[bbbbbbbbbbbbbbbbbbbbbb]';
async function setup() {
  const db = new SQLiteDatabase(':memory:');
  const queue = new SharedQueue(db, (id) =>
    ['bar', 'other'].includes(id)
      ? { id, name: id === 'bar' ? 'The Bar' : 'Other Bar' }
      : undefined,
  );
  const host = await queue.create('Gaute'),
    friend = await queue.member(host.token, { name: 'Stef' });
  return {
    db,
    queue,
    host,
    friend,
    auth: { memberToken: host.memberToken },
    other: { memberToken: friend.memberToken },
  };
}
test('check-ins notify only existing other members, deduplicate repeats and expose no push credentials', async () => {
  const { db, queue, host, friend, auth, other } = await setup();
  try {
    await queue.notifications(host.token, { action: 'subscribe', pushToken: pushA }, auth);
    await queue.notifications(
      host.token,
      { action: 'subscribe', pushToken: pushB, language: 'nb' },
      other,
    );
    const checked = await queue.presence(host.token, { scope: 'member', venueId: 'bar' }, auth);
    assert.deepEqual(checked.metadata.notifications, []);
    const received = await queue.get(host.token, other),
      event = received.metadata.notifications[0];
    assert.equal(event.kind, 'check-in');
    assert.equal(event.memberName, 'Gaute');
    assert.equal(event.venueName, 'The Bar');
    const jobs = db.sqlite.prepare('SELECT * FROM push_deliveries').all();
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].member_id, friend.memberId);
    assert.match(String(jobs[0].payload), /har sjekket inn/);
    assert.equal(
      (await queue.presence(host.token, { scope: 'member', venueId: 'bar' }, auth)).revision,
      checked.revision,
    );
    assert.equal(db.sqlite.prepare('SELECT * FROM push_deliveries').all().length, 1);
    await queue.presence(host.token, { venueId: 'other' }, auth);
    await queue.presence(host.token, { scope: 'member', venueId: null }, auth);
    assert.equal((await queue.get(host.token, other)).metadata.notifications.length, 1);
    const late = await queue.member(host.token, { name: 'Late' });
    assert.deepEqual(
      (await queue.get(host.token, { memberToken: late.memberToken })).metadata.notifications,
      [],
    );
    const { viewToken } = await queue.viewShare(host.token, auth);
    assert.deepEqual((await queue.get(viewToken)).metadata.notifications, []);
    for (const secret of [pushA, pushB, 'recipientIds', 'tokenHash'])
      assert.equal(JSON.stringify(received).includes(secret), false);
    await assert.rejects(queue.comeHere(viewToken, auth), { status: 403 });
    await assert.rejects(queue.notifications(viewToken, { action: 'read', revision: 0 }, auth), {
      status: 403,
    });
  } finally {
    db.close();
  }
});
test('Come here requires a member check-in, derives the destination, and enforces a cooldown under races', async () => {
  const { db, queue, host, auth, other } = await setup();
  try {
    await assert.rejects(queue.comeHere(host.token, {}), { status: 403 });
    await assert.rejects(queue.comeHere(host.token, auth), { status: 400 });
    await queue.presence(host.token, { scope: 'member', venueId: 'bar' }, auth);
    const results = await Promise.allSettled([
      queue.comeHere(host.token, auth),
      queue.comeHere(host.token, auth),
    ]);
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal(
      (results.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason.status,
      429,
    );
    const events = (await queue.get(host.token, other)).metadata.notifications;
    assert.equal(events.filter((n) => n.kind === 'come-here').length, 1);
    assert.equal(events.at(-1)?.venueId, 'bar');
    await queue.notifications(
      host.token,
      { action: 'read', revision: events.at(-1)!.revision },
      other,
    );
    const read = (await queue.get(host.token, other)).metadata.notificationsReadRevision;
    assert.equal(read, events.at(-1)!.revision);
    await queue.notifications(host.token, { action: 'read', revision: 0 }, other);
    assert.equal((await queue.get(host.token, other)).metadata.notificationsReadRevision, read);
    await assert.rejects(
      queue.notifications(host.token, { action: 'read', revision: 99999 }, other),
      { status: 400 },
    );
  } finally {
    db.close();
  }
});
test('durable push jobs retry, track receipts and remove invalid device registrations', async () => {
  const { db, queue, host, auth, other } = await setup();
  try {
    await queue.notifications(host.token, { action: 'subscribe', pushToken: pushB }, other);
    await queue.presence(host.token, { scope: 'member', venueId: 'bar' }, auth);
    const now = Date.now() + 1000;
    await deliverPush(
      db,
      async () => {
        throw new Error('offline');
      },
      undefined,
      now,
    );
    const retried = db.sqlite.prepare('SELECT * FROM push_deliveries').get()!;
    assert.equal(retried.attempts, 1);
    assert.equal(retried.lease_until, 0);
    let sent = 0;
    const send = async (_url: unknown, init?: RequestInit) => {
      sent++;
      assert.equal(JSON.parse(String(init?.body)).to, pushB);
      return Response.json({ data: { status: 'ok', id: 'ticket-1' } });
    };
    await Promise.all([
      deliverPush(db, send as typeof fetch, undefined, now + 20000),
      deliverPush(db, send as typeof fetch, undefined, now + 20000),
    ]);
    assert.equal(sent, 1);
    assert.equal(
      db.sqlite.prepare('SELECT ticket_id FROM push_deliveries').get()?.ticket_id,
      'ticket-1',
    );
    await deliverPush(
      db,
      (async (_url, init) => {
        assert.deepEqual(JSON.parse(String(init?.body)), { ids: ['ticket-1'] });
        return Response.json({
          data: { 'ticket-1': { status: 'error', details: { error: 'DeviceNotRegistered' } } },
        });
      }) as typeof fetch,
      undefined,
      now + 1000000,
    );
    assert.equal(db.sqlite.prepare('SELECT * FROM push_deliveries').all().length, 0);
    assert.equal(db.sqlite.prepare('SELECT * FROM push_subscriptions').all().length, 0);
  } finally {
    db.close();
  }
});
test('opt-out cancels pending deliveries and rejects invalid registration attempts', async () => {
  const { db, queue, host, auth, other } = await setup();
  try {
    await assert.rejects(
      queue.notifications(host.token, { action: 'subscribe', pushToken: pushA }),
      { status: 403 },
    );
    await assert.rejects(
      queue.notifications(
        host.token,
        { action: 'subscribe', pushToken: 'https://attacker.example' },
        other,
      ),
      { status: 400 },
    );
    await queue.notifications(host.token, { action: 'subscribe', pushToken: pushB }, other);
    await queue.presence(host.token, { scope: 'member', venueId: 'bar' }, auth);
    await queue.notifications(host.token, { action: 'unsubscribe', pushToken: pushB }, other);
    let sent = false;
    await deliverPush(
      db,
      (async () => {
        sent = true;
        return Response.json({});
      }) as typeof fetch,
      undefined,
      Date.now() + 1000,
    );
    assert.equal(sent, false);
    assert.equal(db.sqlite.prepare('SELECT * FROM push_deliveries').all().length, 0);
  } finally {
    db.close();
  }
});
