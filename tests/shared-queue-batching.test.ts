import test from 'node:test';
import assert from 'node:assert/strict';
import { SharedQueueSync, type SharedQueueDependencies } from '../src/lib/shared-queue';
import {
  SHARED_BASE_URL,
  type QueueOperation,
  type QueueSnapshot,
  type SharedSession,
} from '../src/lib/shared-protocol';

const bars = ['a', 'b', 'c', 'd', 'e', 'f'];
const session = (): SharedSession => ({
  baseUrl: SHARED_BASE_URL,
  token: 't'.repeat(43),
  memberToken: 'm'.repeat(43),
  memberId: 'member',
  memberName: 'Member',
  installationId: 'device',
  outbox: [],
  snapshot: {
    revision: 1,
    items: bars.map((id, rank) => ({
      id,
      venueId: id,
      venue: `Bar ${id}`,
      beer: 'Beer',
      price: 60,
      ml: 500,
      done: false,
      note: '',
      condition: 'Regular price',
      addedAt: '2026-11-07',
      rank,
    })),
  },
});

function harness(overrides: Partial<SharedQueueDependencies> = {}) {
  const state = new Map<string, unknown>([['convexSession', session()]]);
  const writes: string[] = [];
  const requests: { method: string; input: unknown }[] = [];
  const plans: unknown[] = [];
  let subscription: {
    changed: (snapshot: QueueSnapshot) => void;
    connection: (connected: boolean) => void;
  } = { changed: () => {}, connection: () => {} };
  const sync = new SharedQueueSync((plan) => plans.push(plan), {
    readState: async <T>(key: string) => structuredClone((state.get(key) ?? null) as T | null),
    writeState: async (key, value) => {
      writes.push(key);
      state.set(key, structuredClone(value));
    },
    request: async (method, _credentials, input) => {
      requests.push({ method, input: structuredClone(input) });
      const snapshot = structuredClone(session().snapshot);
      for (const op of (input as QueueOperation[] | undefined) ?? [])
        if (op.type === 'patch' && op.patch?.rank !== undefined) {
          const item = snapshot.items.find((x) => x.id === op.itemId);
          if (item) item.rank = op.patch.rank;
        }
      return snapshot;
    },
    subscribe: (_credentials, changed, connection) => {
      subscription = { changed, connection };
      return () => {};
    },
    close() {},
    ...overrides,
  });
  return { sync, state, writes, requests, plans, live: () => subscription };
}
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
};

test('a bar reorder queues every rank change in one update, one save and one request', async () => {
  const h = harness();
  await h.sync.hydrate();
  h.sync.setActive(true);
  await settle();
  const plans = h.plans.length,
    saves = h.writes.filter((key) => key === 'convexSession').length,
    applied = h.requests.filter((request) => request.method === 'apply').length;
  // Move the last bar to the front: every bar's rank changes.
  h.sync.reorderBar('f', 'a', false);
  assert.equal(h.plans.length, plans + 1, 'one rendered update for the gesture');
  const queued = h.sync.session!.outbox.map((op) => [op.itemId, op.patch?.rank]);
  assert.deepEqual(queued, [
    ['f', 0],
    ['a', 1],
    ['b', 2],
    ['c', 3],
    ['d', 4],
    ['e', 5],
  ]);
  await settle();
  const apply = h.requests.filter((request) => request.method === 'apply');
  assert.equal(apply.length, applied + 1, 'one request carries the whole reorder');
  assert.deepEqual(
    (apply.at(-1)!.input as QueueOperation[]).map((op) => op.itemId),
    ['f', 'a', 'b', 'c', 'd', 'e'],
  );
  // Before the batch, each row saved the whole session again.
  assert.ok(
    h.writes.filter((key) => key === 'convexSession').length - saves <= 3,
    `${h.writes.filter((key) => key === 'convexSession').length - saves} session saves`,
  );
  assert.equal(h.sync.session!.outbox.length, 0);
  assert.equal(h.sync.status, 'synced');
});

test('a reorder that changes nothing queues nothing', async () => {
  const h = harness();
  await h.sync.hydrate();
  const plans = h.plans.length;
  h.sync.reorderBar('a', 'b', false);
  assert.equal(h.sync.session!.outbox.length, 0);
  assert.equal(h.plans.length, plans);
});

test('connection state: a first socket is connecting, only a lost connection is disconnected', async () => {
  const h = harness({
    // The first request waits for the identity runtime, like a cold start.
    request: () => new Promise(() => {}),
  });
  await h.sync.hydrate();
  assert.equal(h.sync.status, 'offline');
  assert.equal(h.sync.connection, 'connecting');
  h.sync.setActive(true);
  h.live().connection(false);
  assert.equal(h.sync.connection, 'connecting');
  h.live().changed(structuredClone(session().snapshot));
  assert.equal(h.sync.connection, 'connected');
  assert.equal(h.sync.status, 'synced');
  h.live().connection(false);
  assert.equal(h.sync.connection, 'disconnected');
  // Returning to the foreground opens a new socket: an attempt, not an outage.
  h.sync.setActive(false);
  h.sync.setActive(true);
  assert.equal(h.sync.connection, 'connecting');
  h.live().connection(false);
  assert.equal(h.sync.connection, 'connecting');
});

test('a device that loses its network reports the paused group offline, not still synced', async () => {
  const h = harness({ request: () => new Promise(() => {}) });
  await h.sync.hydrate();
  h.sync.setActive(true);
  h.live().changed(structuredClone(session().snapshot));
  assert.equal(h.sync.status, 'synced');
  // The browser goes offline: the Store pauses the live connection.
  h.sync.setActive(false);
  assert.equal(h.sync.status, 'synced', 'a hidden tab only pauses');
  h.sync.markOffline();
  assert.equal(h.sync.status, 'offline');
  assert.equal(h.sync.connection, 'disconnected');
  // Reconnecting is a new attempt that ends synced again.
  h.sync.setActive(true);
  assert.equal(h.sync.connection, 'connecting');
  h.live().changed(structuredClone(session().snapshot));
  assert.equal(h.sync.status, 'synced');
  // While connected, the live connection decides; marking does nothing.
  h.sync.markOffline();
  assert.equal(h.sync.status, 'synced');
});
