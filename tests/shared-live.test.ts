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

test('merged group work cannot borrow another retained member role and uses a current authenticated snapshot', async () => {
  const f = harness();
  await f.sync.hydrate();
  const saved = session();
  saved.outbox = [
    { id: 'original-operation', itemId: 'item', type: 'remove', memberId: 'host', occurredAt: 1 },
  ];
  const access = {
    token: saved.token,
    memberToken: 'r'.repeat(43),
    memberId: 'host',
    memberName: 'Original',
    groupKey: 'group',
  };
  await assert.rejects(
    f.sync.resumeMergedGroupDraft(saved, { ...access, memberId: 'other' }),
    /another group membership/,
  );
  f.handle(async () => ({ revision: 5, items: [], memberId: 'host', access: 'edit' }));
  await f.sync.resumeMergedGroupDraft(saved, access);
  assert.equal(f.sync.session?.memberToken, access.memberToken);
  assert.equal(f.sync.session?.adminToken, undefined);
  assert.equal(f.sync.session?.snapshot.revision, 5);
  assert.deepEqual(f.sync.session?.outbox, saved.outbox);
  assert.equal(f.requests[0]?.method, 'snapshot');
  f.sync.setActive(false);
});

test('new evening edits carry immutable generation fences and stale edits survive until verified discard', async () => {
  const initial = session();
  initial.snapshot.metadata = {
    members: [],
    adminMemberId: 'host',
    rounds: [],
    routes: [],
    eveningRevision: 2,
    participationRevision: 3,
  };
  const h = harness(initial);
  await h.start();
  h.sync.setActive(false);
  h.sync.patch(item.id, { note: 'Only this evening' });
  await settle();
  const pending = JSON.parse(JSON.stringify(h.sync.session!.outbox));
  assert.equal(pending[0].eveningRevision, 2);
  assert.equal(pending[0].participationRevision, 3);
  await assert.rejects(h.sync.discardEndedEveningEdits(), /active evening/);
  h.handle(async (method) => {
    if (method === 'apply') throw Error('These changes belong to an earlier evening.');
    return h.sync.session!.snapshot;
  });
  h.sync.setActive(true);
  await settle();
  h.subscriptions.at(-1)!.next({
    ...initial.snapshot,
    revision: 20,
    metadata: { ...initial.snapshot.metadata!, eveningRevision: 3, participationRevision: 4 },
  });
  await h.sync.sync();
  await settle();
  assert.deepEqual(JSON.parse(JSON.stringify(h.sync.session!.outbox)), pending);
  const saved = structuredClone(h.state.get('convexSession') as SharedSession);
  assert.deepEqual(saved.outbox, pending);
  const restarted = harness(saved);
  await restarted.sync.hydrate();
  assert.equal(restarted.sync.pending, 1);
  await restarted.sync.discardEndedEveningEdits();
  assert.equal(restarted.sync.pending, 0);
  assert.deepEqual((restarted.state.get('convexSession') as SharedSession).outbox, []);
  h.sync.setActive(false);
  restarted.sync.setActive(false);
});

test('silent storage failure cannot acknowledge discarded group edits', async () => {
  const initial = session();
  initial.snapshot.metadata = {
    members: [],
    adminMemberId: 'host',
    rounds: [],
    routes: [],
    eveningClosedAt: Date.now(),
  };
  initial.outbox = [{ id: 'unsent', type: 'patch', itemId: item.id, patch: { note: 'Keep me' } }];
  const state = new Map<string, unknown>([['convexSession', structuredClone(initial)]]);
  let silent = false;
  const sync = new SharedQueueSync(() => {}, {
    readState: async <T>(key: string) => structuredClone(state.get(key) ?? null) as T | null,
    writeState: async (key, value) => {
      if (!silent || key !== 'convexSession') state.set(key, structuredClone(value));
    },
    request: async () => {
      throw Error('Offline');
    },
    subscribe: () => () => {},
    close: () => {},
  });
  await sync.hydrate();
  silent = true;
  await assert.rejects(sync.discardEndedEveningEdits(), /verify/);
  assert.equal(sync.pending, 1);
  assert.equal((state.get('convexSession') as SharedSession).outbox[0].id, 'unsent');
  silent = false;
  await sync.discardEndedEveningEdits();
  assert.equal(sync.pending, 0);
});

test('saving a group retains its name across leaving and restart', async () => {
  const h = harness();
  await h.start();
  h.handle(async (method) => {
    if (method === 'lifecycle')
      return {
        ...h.sync.session!.snapshot,
        revision: 10,
        metadata: {
          members: [],
          adminMemberId: 'host',
          rounds: [],
          routes: [],
          name: 'Friday crew',
          saved: true,
        },
      };
    return h.sync.session!.snapshot;
  });
  await h.sync.groupLifecycle('save', 'Friday crew');
  assert.equal(h.sync.savedGroups[0].label, 'Friday crew');
  await h.sync.leave();
  const fresh = harness();
  fresh.state.clear();
  for (const [key, value] of h.state) fresh.state.set(key, structuredClone(value));
  await fresh.sync.hydrate();
  assert.equal(fresh.sync.savedGroups[0].label, 'Friday crew');
  assert.equal(fresh.sync.savedGroups[0].saved, true);
  fresh.sync.setActive(false);
  h.sync.setActive(false);
});
