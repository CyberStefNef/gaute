import test from 'node:test';
import assert from 'node:assert/strict';
import { SharedQueueSync, type SharedQueueDependencies } from '../src/lib/shared-queue';
import {
  SHARED_BASE_URL,
  applyOperations,
  type QueueSnapshot,
  type SharedSession,
  type SharedItem,
} from '../src/lib/shared-protocol';
const item: SharedItem = {
  id: 'beer',
  venueId: 'bar',
  venue: 'Bar',
  beer: 'Lager',
  price: 59,
  ml: 500,
  done: false,
  note: '',
  condition: 'Regular',
  addedAt: '2026-10-19',
  rank: 0,
};
const session = (): SharedSession => ({
  token: 't'.repeat(43),
  memberToken: 'm'.repeat(43),
  adminToken: 'a'.repeat(43),
  memberId: 'host',
  memberName: 'Gaute',
  baseUrl: SHARED_BASE_URL,
  installationId: 'device',
  snapshot: { revision: 1, items: [item] },
  outbox: [],
});
const settle = async () => {
  for (let i = 0; i < 80; i++) await Promise.resolve();
};
function harness(initial = session()) {
  const state = new Map<string, unknown>([['convexSession', structuredClone(initial)]]);
  const subscriptions: {
    next: (s: QueueSnapshot) => void;
    connection: (v: boolean) => void;
    closed: boolean;
  }[] = [];
  const requests: { method: string; input: unknown; credentials: unknown }[] = [];
  const plans: unknown[] = [];
  let handler: SharedQueueDependencies['request'] = async (method, _, input) => {
    const current = state.get('convexSession') as SharedSession;
    return method === 'apply'
      ? {
          ...applyOperations(current.snapshot, input as any),
          revision: current.snapshot.revision + 1,
        }
      : current.snapshot;
  };
  let closes = 0;
  const deps: SharedQueueDependencies = {
    readState: async <T>(key: string) => structuredClone(state.get(key) ?? null) as T | null,
    writeState: async (key, value) => {
      state.set(key, structuredClone(value));
    },
    request: async (method, credentials, input) => {
      requests.push({ method, credentials, input });
      return handler(method, credentials, input);
    },
    subscribe: (_, next, connection) => {
      const sub = { next, connection, closed: false };
      subscriptions.push(sub);
      return () => {
        sub.closed = true;
      };
    },
    close: () => {
      closes++;
    },
  };
  const sync = new SharedQueueSync((plan) => plans.push(plan), deps);
  return {
    sync,
    state,
    requests,
    subscriptions,
    plans,
    closes: () => closes,
    handle: (next: typeof handler) => {
      handler = next;
    },
    start: async () => {
      await sync.hydrate();
      sync.setActive(true);
      await settle();
    },
  };
}
test('confirmed membership deletion removes active credentials and does not merge them back from storage', async () => {
  const h = harness();
  await h.start();
  const invite = h.sync.shareUrl;
  h.handle(async (method) => {
    assert.equal(method, 'deleteMembership');
    return { deleted: true };
  });
  await h.sync.deleteGroupIdentity(invite);
  assert.equal(h.sync.session, null);
  assert.deepEqual(h.sync.savedGroups, []);
  assert.deepEqual(h.state.get('convexGroupIdentities'), {});
  assert.equal(h.state.get('convexSession'), null);
  const deletion = h.requests.find((r) => r.method === 'deleteMembership');
  assert.ok(deletion);
  assert.equal(
    (deletion.credentials as { memberToken: string }).memberToken,
    session().memberToken,
  );
  assert.ok(h.subscriptions.every((sub) => sub.closed));
});

test('failed or unacknowledged deletion preserves credentials so the user can retry', async () => {
  for (const fail of [true, false]) {
    const h = harness();
    await h.start();
    h.handle(async () => {
      if (fail) throw new Error('offline');
      return {};
    });
    await assert.rejects(() => h.sync.deleteGroupIdentity(h.sync.shareUrl));
    assert.equal(h.sync.session?.memberToken, session().memberToken);
    assert.equal(h.sync.savedGroups.length, 1);
    assert.ok((h.state.get('convexSession') as SharedSession).memberToken);
    h.sync.setActive(false);
  }
});
test('Convex subscriptions update shared state and reject older revisions without HTTP polling', async () => {
  const h = harness();
  await h.start();
  const reads = h.requests.length;
  h.subscriptions[0].next({ revision: 3, items: [{ ...item, note: 'Meet outside' }] });
  h.subscriptions[0].next({ revision: 2, items: [{ ...item, note: 'Old' }] });
  await settle();
  assert.equal(h.sync.session?.snapshot.items[0].note, 'Meet outside');
  assert.equal(h.requests.length, reads);
  h.sync.setActive(false);
  assert.equal(h.subscriptions[0].closed, true);
  assert.equal(h.closes(), 1);
});
test('offline beer increments survive app restart and replay the same durable operation ID', async () => {
  const h = harness();
  await h.sync.hydrate();
  h.sync.countBeer('beer', 1);
  await settle();
  const saved = h.state.get('convexSession') as SharedSession;
  assert.equal(saved.outbox.length, 1);
  const operation = saved.outbox[0].id;
  const reloaded = harness(saved);
  await reloaded.start();
  assert.equal(
    (reloaded.requests.find((r) => r.method === 'apply')?.input as any)[0].id,
    operation,
  );
  assert.equal(reloaded.sync.pending, 0);
  assert.equal(reloaded.sync.session?.snapshot.items[0].beerCounts?.host, 1);
});
test('failed writes retain the outbox and reconnect drains it without losing unrelated remote fields', async () => {
  const h = harness();
  await h.start();
  h.handle(async () => {
    throw new TypeError('Offline');
  });
  h.sync.countBeer('beer', 1);
  await settle();
  assert.equal(h.sync.pending, 1);
  assert.equal(h.sync.status, 'offline');
  const op = h.sync.session!.outbox[0].id;
  h.handle(async (method, _, input) => {
    assert.equal(method, 'apply');
    assert.equal((input as any)[0].id, op);
    return applyOperations(
      { revision: 3, items: [{ ...item, note: 'Remote note' }] },
      input as any,
    );
  });
  h.subscriptions.at(-1)!.connection(true);
  await settle();
  assert.equal(h.sync.pending, 0);
  assert.equal(h.sync.session?.snapshot.items[0].note, 'Remote note');
  assert.equal(h.sync.session?.snapshot.items[0].beerCounts?.host, 1);
});
test('an acknowledged batch cannot discard a second optimistic edit or roll back a newer subscription', async () => {
  const h = harness();
  await h.start();
  let acknowledge!: (s: QueueSnapshot) => void;
  h.handle(
    async () =>
      new Promise<QueueSnapshot>((resolve) => {
        acknowledge = resolve;
      }),
  );
  h.sync.patch('beer', { note: 'Local' });
  await settle();
  h.sync.setActive(false);
  h.sync.countBeer('beer', 1);
  await settle();
  acknowledge({ revision: 2, items: [{ ...item, note: 'Local' }] });
  await settle();
  assert.equal(h.sync.pending, 1);
  assert.equal(h.sync.session?.outbox[0].type, 'drink');
});
test('viewer mutations fail before any network request and viewer credentials are stripped', async () => {
  const s = session();
  s.token = 'view.' + 'b'.repeat(64) + '.' + 'v'.repeat(43);
  const h = harness(s);
  await h.start();
  const reads = h.requests.length;
  assert.throws(() => h.sync.countBeer('beer', 1), /view-only/);
  await assert.rejects(h.sync.checkIn('bar'), /view-only/);
  assert.equal(h.requests.length, reads);
  assert.equal(h.sync.session?.memberToken, undefined);
  assert.equal(h.sync.session?.adminToken, undefined);
  assert.equal(h.sync.pending, 0);
});
test('old subscriptions cannot change a paused group and resume creates exactly one new subscription', async () => {
  const h = harness();
  await h.start();
  const old = h.subscriptions[0];
  h.sync.setActive(false);
  old.next({ revision: 8, items: [] });
  assert.equal(h.sync.session?.snapshot.revision, 1);
  h.sync.setActive(true);
  h.sync.setActive(true);
  await settle();
  assert.equal(h.subscriptions.length, 2);
  h.subscriptions[1].next({ revision: 9, items: [{ ...item, note: 'Restored' }] });
  assert.equal(h.sync.session?.snapshot.revision, 9);
});

test('an own mutation observed through a subscription removes its optimistic increment before RPC acknowledgement', async () => {
  const h = harness();
  await h.start();
  let acknowledge!: (value: QueueSnapshot) => void;
  h.handle(
    async () =>
      new Promise((resolve) => {
        acknowledge = resolve;
      }),
  );
  h.sync.countBeer('beer', 1);
  await settle();
  const id = h.sync.session!.outbox[0].id;
  const committed = {
    revision: 2,
    acceptedOperationIds: [id],
    items: [{ ...item, beerCounts: { host: 1 } }],
  };
  h.subscriptions[0].next(committed);
  assert.equal(h.sync.pending, 0);
  assert.equal((h.plans.at(-1) as SharedItem[])[0].beerCounts?.host, 1);
  acknowledge(committed);
  await settle();
  assert.equal(h.sync.session?.snapshot.items[0].beerCounts?.host, 1);
});
