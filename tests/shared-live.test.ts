import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SharedQueueSync,
  joinParameters,
  type LiveSocket,
  type SharedQueueDependencies,
} from '../src/lib/shared-queue';
import {
  SHARED_BASE_URL,
  applyOperations,
  type QueueSnapshot,
  type SharedSession,
  type SharedItem,
} from '../src/lib/shared-protocol';
import type { RoutePlan } from '../src/lib/routes';
import type { PlannedBeer } from '../src/lib/domain';

const token = 't'.repeat(43),
  memberToken = 'm'.repeat(43),
  adminToken = 'a'.repeat(43);
const beer: SharedItem = {
  id: 'beer',
  venueId: 'bar',
  venue: 'Bar',
  beer: 'Lager',
  price: 59,
  ml: 500,
  done: false,
  note: '',
  condition: 'Regular',
  source: 'https://bar.test',
  addedAt: '2026-10-16',
  rank: 0,
};
const snapshot = (revision = 1, items = [beer]): QueueSnapshot => ({ revision, items });
const session = (): SharedSession => ({
  token,
  memberToken,
  adminToken,
  memberId: 'host',
  memberName: 'Gaute',
  baseUrl: SHARED_BASE_URL,
  installationId: 'device',
  snapshot: snapshot(),
  outbox: [],
});
const settle = async () => {
  for (let i = 0; i < 60; i++) await Promise.resolve();
};
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};
class Socket implements LiveSocket {
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  sent: string[] = [];
  closed = false;
  constructor(readonly url: string) {}
  send(data: string) {
    this.sent.push(data);
  }
  close() {
    this.closed = true;
  }
  open() {
    this.onopen?.();
  }
  frame(value: unknown) {
    this.onmessage?.({ data: JSON.stringify(value) });
  }
  drop() {
    this.onclose?.();
  }
}
function harness(initial: SharedSession | null = session()) {
  const state = new Map<string, unknown>([['sharedSession', initial]]),
    sockets: Socket[] = [],
    plans: (PlannedBeer[] | null)[] = [],
    statuses: string[] = [];
  type Timer = ReturnType<typeof setTimeout>;
  const timers = new Map<Timer, { due: number; callback: () => void }>();
  let now = 0,
    ids = 0;
  const requests: { url: string; input?: RequestInit }[] = [];
  let handler = async (_url: string, input?: RequestInit) => {
    const s = state.get('sharedSession') as SharedSession | null;
    return s?.snapshot || snapshot();
  };
  const deps: SharedQueueDependencies = {
    readState: async <T>(key: string) => (structuredClone(state.get(key)) ?? null) as T | null,
    writeState: async (key, value) => {
      state.set(key, structuredClone(value));
    },
    fetch: (async (url, input) => {
      requests.push({ url: String(url), input });
      return Response.json(await handler(String(url), input));
    }) as typeof fetch,
    socket: (url) => {
      const socket = new Socket(url);
      sockets.push(socket);
      return socket;
    },
    later: (callback, delay) => {
      const id = ++ids as unknown as Timer;
      timers.set(id, { due: now + delay, callback });
      return id;
    },
    cancel: (timer) => {
      timers.delete(timer);
    },
    random: () => 0.5,
  };
  const sync = new SharedQueueSync((plan) => {
    plans.push(plan);
    statuses.push(sync.status);
  }, deps);
  return {
    sync,
    state,
    sockets,
    plans,
    statuses,
    requests,
    timers,
    deps,
    handle: (next: typeof handler) => {
      handler = next;
    },
    async start() {
      await sync.hydrate();
      sync.setActive(true);
      await settle();
      sockets.at(-1)!.open();
      sockets.at(-1)!.frame({ type: 'snapshot', snapshot: sync.session!.snapshot });
      await settle();
    },
    async advance(ms: number) {
      const end = now + ms;
      while (true) {
        const next = [...timers]
          .filter(([, timer]) => timer.due <= end)
          .sort((a, b) => a[1].due - b[1].due)[0];
        if (!next) break;
        now = next[1].due;
        timers.delete(next[0]);
        next[1].callback();
        await settle();
      }
      now = end;
      await settle();
    },
  };
}

test('live snapshots update every message, guard old revisions and heartbeat without polling or syncing flashes', async () => {
  const h = harness();
  await h.start();
  const ws = h.sockets[0];
  assert.equal(ws.url, 'wss://gaute.beer/api/live');
  assert.deepEqual(JSON.parse(ws.sent[0]), { type: 'subscribe', token, memberToken });
  assert.ok(!ws.url.includes(token));
  assert.ok(!ws.sent.join('').includes(adminToken));
  ws.frame({ type: 'snapshot', snapshot: snapshot(3, [{ ...beer, note: 'Friend changed this' }]) });
  ws.frame({
    type: 'snapshot',
    snapshot: snapshot(4, [{ ...beer, done: true, note: 'Next change' }]),
  });
  ws.frame({ type: 'snapshot', snapshot: snapshot(2) });
  await settle();
  assert.equal(h.plans.at(-1)?.[0].note, 'Next change');
  assert.equal(h.plans.at(-1)?.[0].done, true);
  const requests = h.requests.length,
    states = h.statuses.length;
  for (let i = 0; i < 4; i++) {
    await h.advance(25000);
    assert.deepEqual(JSON.parse(ws.sent.at(-1)!), { type: 'ping' });
    ws.frame({ type: 'pong' });
  }
  assert.equal(h.requests.length, requests, 'idle connection does not GET the queue');
  assert.ok(h.statuses.slice(states).every((s) => s === 'synced'));
  h.sync.setActive(false);
  assert.equal(h.timers.size, 0);
  assert.equal(ws.closed, true);
});

test('a slow POST acknowledges only its batch without rolling back newer push or a second optimistic edit', async () => {
  const h = harness();
  await h.start();
  const first = deferred<QueueSnapshot>(),
    second = deferred<QueueSnapshot>();
  let posts = 0;
  h.handle(async (_url, input) => {
    if (input?.method === 'POST') return ++posts === 1 ? first.promise : second.promise;
    return snapshot(1);
  });
  h.sync.patch('beer', { note: 'Local note' });
  await settle();
  assert.equal(posts, 1);
  h.sync.patch('beer', { done: true });
  await settle();
  h.sockets[0].frame({
    type: 'snapshot',
    snapshot: snapshot(5, [{ ...beer, note: 'Local note', price: 65 }]),
  });
  first.resolve(snapshot(2, [{ ...beer, note: 'Local note' }]));
  await settle();
  assert.equal(h.sync.pending, 1);
  assert.equal(posts, 2);
  assert.equal(h.plans.at(-1)?.[0].price, 65);
  assert.equal(h.plans.at(-1)?.[0].done, true);
  second.resolve(snapshot(6, [{ ...beer, note: 'Local note', price: 65, done: true }]));
  await settle();
  assert.equal(h.sync.pending, 0);
  assert.equal(h.sync.session?.snapshot.revision, 6);
  assert.equal((h.state.get('sharedSession') as SharedSession).outbox.length, 0);
  h.sync.setActive(false);
});

test('same-revision recovery HTTP cannot overwrite a later personalized live projection', async () => {
  const h = harness(),
    response = deferred<QueueSnapshot>();
  h.handle(async () => response.promise);
  await h.sync.hydrate();
  h.sync.setActive(true);
  await settle();
  h.sockets[0].open();
  const newer = {
    ...snapshot(2),
    metadata: {
      members: [{ id: 'host', name: 'Renamed' }],
      adminMemberId: 'host',
      rounds: [],
      routes: [],
    },
  };
  h.sockets[0].frame({ type: 'snapshot', snapshot: newer });
  response.resolve({
    ...newer,
    metadata: { ...newer.metadata, members: [{ id: 'host', name: 'Old' }] },
  });
  await settle();
  assert.equal(h.sync.session?.snapshot.metadata?.members[0].name, 'Renamed');
  h.sync.setActive(false);
});

test('persisted optimistic outbox retries on reconnect with bounded backoff and stops in background', async () => {
  const initial = session();
  initial.outbox = [
    { id: 'saved-edit', itemId: 'beer', type: 'patch', patch: { note: 'Offline note' } },
  ];
  const h = harness(initial);
  let fail = true,
    server = snapshot();
  h.handle(async (_url, input) => {
    if (fail) throw new TypeError('offline');
    if (input?.method === 'POST') {
      const ops = JSON.parse(input.body as string).operations;
      server = { ...applyOperations(server, ops), revision: server.revision + 1 };
    }
    return server;
  });
  await h.sync.hydrate();
  assert.equal(h.plans.at(-1)?.[0].note, 'Offline note');
  h.sync.setActive(true);
  await settle();
  assert.equal(h.sync.pending, 1);
  assert.equal(h.sync.status, 'offline');
  assert.equal(h.sockets.length, 1);
  await h.advance(899);
  assert.equal(h.sockets.length, 1);
  await h.advance(1);
  assert.equal(h.sockets.length, 2);
  await h.advance(1799);
  assert.equal(h.sockets.length, 2);
  h.sync.setActive(false);
  const count = h.sockets.length;
  await h.advance(60000);
  assert.equal(h.sockets.length, count);
  assert.equal(h.timers.size, 0);
  fail = false;
  h.sync.setActive(true);
  await settle();
  const ws = h.sockets.at(-1)!;
  ws.open();
  ws.frame({ type: 'snapshot', snapshot: server });
  await settle();
  assert.equal(h.sync.pending, 0);
  assert.equal(h.sync.session?.snapshot.items[0].note, 'Offline note');
  assert.equal(h.sync.status, 'synced');
  h.sync.setActive(false);
});

test('lost heartbeat reconnects once, ignores stale socket events and leaves no timers after leave', async () => {
  const h = harness();
  await h.start();
  const old = h.sockets[0],
    lateMessage = old.onmessage!;
  await h.advance(35000);
  assert.equal(old.closed, true);
  assert.equal(h.sync.status, 'offline');
  await h.advance(900);
  assert.equal(h.sockets.length, 2);
  h.sockets[1].open();
  h.sockets[1].frame({ type: 'snapshot', snapshot: snapshot(7, [{ ...beer, note: 'Recovered' }]) });
  await settle();
  lateMessage({ data: JSON.stringify({ type: 'snapshot', snapshot: snapshot(99) }) });
  assert.equal(h.sync.session?.snapshot.revision, 7);
  await h.sync.leave();
  assert.equal(h.timers.size, 0);
  assert.equal(h.sync.status, 'personal');
  assert.ok(h.sockets.every((ws) => ws.closed));
});

test('web invitation fragments and native Router parameters preserve only group and saved-route parameters', () => {
  assert.deepEqual(
    joinParameters({}, '#session=' + token + '&route=route%2Fone&adminToken=never'),
    { session: token, route: 'route/one' },
  );
  assert.deepEqual(joinParameters({ session: token, route: 'native' }), {
    session: token,
    route: 'native',
  });
  assert.deepEqual(joinParameters({ '#': 'session=' + token + '&route=router-fragment' }), {
    session: token,
    route: 'router-fragment',
  });
});

test('background cancels an in-flight flush and foreground retries the same durable operation', async () => {
  const h = harness();
  await h.start();
  let canceled = false;
  h.handle(
    async (_url, input) =>
      new Promise<QueueSnapshot>((_resolve, reject) => {
        input?.signal?.addEventListener('abort', () => {
          canceled = true;
          reject(new Error('Request aborted'));
        });
      }),
  );
  h.sync.patch('beer', { note: 'Keep this through suspension' });
  await settle();
  const id = h.sync.session!.outbox[0].id;
  h.sync.setActive(false);
  await settle();
  assert.equal(canceled, true);
  assert.equal(h.timers.size, 0);
  assert.equal(h.sync.pending, 1);
  assert.equal((h.state.get('sharedSession') as SharedSession).outbox[0].id, id);
  h.handle(async (_url, input) => ({
    ...applyOperations(snapshot(), JSON.parse(input?.body as string).operations),
    revision: 2,
  }));
  h.sync.setActive(true);
  await settle();
  assert.equal(h.sync.pending, 0);
  assert.equal(h.plans.at(-1)?.[0].note, 'Keep this through suspension');
  h.sync.setActive(false);
});

test('identity changes replace the subscription and repeated failures back off without exceeding 30 seconds', async () => {
  const h = harness();
  await h.start();
  const rotated = 'r'.repeat(43),
    old = h.sockets[0];
  h.handle(async (url) =>
    url.endsWith('/api/members')
      ? ({
          memberToken: rotated,
          memberId: 'host',
          snapshot: snapshot(2),
        } as unknown as QueueSnapshot)
      : snapshot(2),
  );
  await h.sync.renameMember('New name');
  await settle();
  assert.equal(old.closed, true);
  assert.equal(h.sockets.length, 2);
  const ws = h.sockets[1];
  ws.open();
  assert.deepEqual(JSON.parse(ws.sent[0]), { type: 'subscribe', token, memberToken: rotated });
  for (let attempt = 0; attempt < 8; attempt++) {
    h.sockets.at(-1)!.drop();
    await settle();
    const retry = [...h.timers.values()].find((timer) => timer.due < Infinity)!;
    assert.ok(retry, 'reconnection is scheduled');
    const count: number = h.sockets.length;
    await h.advance(Math.min(30000, 1000 * 2 ** Math.min(attempt, 5)) * 0.9);
    assert.equal(h.sockets.length, count + 1);
  }
  h.sync.setActive(false);
  assert.equal(h.timers.size, 0);
});

test('edits made while offline remain saved and report offline until the connection resumes', async () => {
  const h = harness();
  await h.sync.hydrate();
  h.sync.patch('beer', { done: true });
  await settle();
  assert.equal(h.sync.status, 'offline');
  assert.equal(h.sync.pending, 1);
  assert.equal(h.requests.length, 0);
  assert.equal((h.state.get('sharedSession') as SharedSession).outbox[0].patch?.done, true);
});

test('browser-style reload restores the active group and secrets without joining or renaming a second member', async () => {
  const initial = session();
  initial.snapshot = {
    ...snapshot(),
    metadata: {
      members: [
        { id: 'host', name: 'Original host' },
        { id: 'friend', name: 'Friend' },
      ],
      adminMemberId: 'host',
      rounds: [],
      routes: [],
    },
  };
  const h = harness(initial);
  await h.start();
  h.sync.setActive(false);
  const restored = new SharedQueueSync(() => {}, h.deps);
  await restored.hydrate();
  restored.setActive(true);
  await settle();
  const requestCount = h.requests.length;
  await restored.join(token);
  await settle();
  assert.equal(
    h.requests.length,
    requestCount,
    'same persisted invitation needs no member registration',
  );
  assert.equal(restored.session?.memberToken, memberToken);
  assert.equal(restored.session?.adminToken, adminToken);
  assert.equal(restored.session?.memberId, 'host');
  assert.equal(restored.session?.memberName, 'Original host');
  assert.deepEqual(restored.savedGroups, [
    {
      invite: SHARED_BASE_URL + '/join#session=' + token,
      label: 'Original host · Friend',
      memberName: 'Original host',
      current: true,
    },
  ]);
  assert.deepEqual(Object.keys(restored.savedGroups[0]).sort(), [
    'current',
    'invite',
    'label',
    'memberName',
  ]);
  restored.setActive(false);
  await restored.leave();
  const reopened = new SharedQueueSync(() => {}, h.deps);
  await reopened.hydrate();
  assert.equal(reopened.session, null);
  assert.equal(reopened.savedGroups.length, 1);
  assert.equal(reopened.savedGroups[0].current, false);
  h.handle(async (url, input) => {
    assert.ok(url.endsWith('/api/queue'));
    assert.equal(input?.method, 'GET');
    const headers = input?.headers as Record<string, string>;
    assert.equal(headers['X-Queue-Member'], memberToken);
    assert.equal(headers['X-Queue-Admin'], adminToken);
    return initial.snapshot;
  });
  await reopened.join(reopened.savedGroups[0].invite);
  assert.equal((reopened.session as SharedSession | null)?.adminToken, adminToken);
  assert.equal(reopened.savedGroups[0].current, true);
  reopened.patch('beer', { note: 'Saved before switching' });
  await settle();
  const before = reopened.session;
  await assert.rejects(() => reopened.join('z'.repeat(43)), /pending changes/);
  assert.equal(reopened.session, before);
  assert.equal(reopened.pending, 1);
});

test('saving from a stale browser tab retains a group saved by another tab after hydration', async () => {
  const h = harness();
  await h.sync.hydrate();
  const other = 'o'.repeat(43),
    key = SHARED_BASE_URL + '#' + other;
  h.state.set('sharedGroupIdentities', {
    [key]: {
      memberToken: 'p'.repeat(43),
      memberId: 'other',
      memberName: 'Other friend',
      label: 'Other group',
    },
  });
  h.sync.patch('beer', { note: 'Current tab edit' });
  await settle();
  const stored = h.state.get('sharedGroupIdentities') as Record<string, { memberToken: string }>;
  assert.equal(Object.keys(stored).length, 2);
  assert.equal(stored[key].memberToken, 'p'.repeat(43));
  const reloaded = new SharedQueueSync(() => {}, h.deps);
  await reloaded.hydrate();
  assert.equal(reloaded.savedGroups.length, 2);
  assert.ok(
    reloaded.savedGroups.some((g) => g.invite.endsWith(other) && g.label === 'Other group'),
  );
  assert.equal(reloaded.session?.memberToken, memberToken);
  assert.equal(reloaded.pending, 1);
});

const viewToken = 'view.' + 'b'.repeat(64) + '.' + 'v'.repeat(43);
const viewerSnapshot = (): QueueSnapshot => ({
  ...snapshot(),
  access: 'view',
  metadata: {
    members: [{ id: 'host', name: 'Host' }],
    adminMemberId: 'host',
    rounds: [],
    routes: [],
    currentVenueId: 'bar',
    currentVenueName: 'Current bar',
  },
});
test('view invitations join with GET only, strip all editor identity and restore a saved viewer without member creation', async () => {
  const h = harness(null);
  h.state.set('sharedGroupIdentities', {
    [SHARED_BASE_URL + '#' + viewToken]: {
      memberToken,
      adminToken,
      memberId: 'host',
      memberName: 'Should not inherit',
      viewToken,
    },
  });
  h.handle(async (_url, input) => {
    assert.notEqual(input?.method, 'POST');
    const headers = input?.headers as Record<string, string>;
    assert.equal(headers.Authorization, 'Bearer ' + viewToken);
    assert.equal(headers['X-Queue-Member'], undefined);
    assert.equal(headers['X-Queue-Admin'], undefined);
    return viewerSnapshot();
  });
  await h.sync.hydrate();
  h.sync.setActive(true);
  await h.sync.join(SHARED_BASE_URL + '/join#view=' + viewToken, 'Ignore viewer nickname');
  await settle();
  assert.equal(h.sync.readonly, true);
  assert.equal(h.state.has('installationId'), false);
  assert.equal(h.sync.session?.installationId, '');
  assert.equal(h.sync.session?.memberName, 'View only');
  for (const field of ['memberToken', 'adminToken', 'memberId', 'viewToken'] as const)
    assert.equal(h.sync.session?.[field], undefined);
  const stored = h.state.get('sharedSession') as SharedSession;
  assert.ok(!JSON.stringify(stored).includes(memberToken));
  assert.ok(!JSON.stringify(stored).includes(adminToken));
  assert.equal(h.sync.shareUrl, SHARED_BASE_URL + '/join#view=' + viewToken);
  assert.equal(h.sync.viewShareUrl, h.sync.shareUrl);
  assert.equal(h.sync.savedGroups[0].label, 'View-only · Current bar');
  h.sockets[0].open();
  assert.deepEqual(JSON.parse(h.sockets[0].sent[0]), { type: 'subscribe', token: viewToken });
  h.sockets[0].frame({
    type: 'snapshot',
    snapshot: {
      ...viewerSnapshot(),
      revision: 3,
      metadata: {
        ...viewerSnapshot().metadata!,
        currentVenueId: 'next',
        currentVenueName: 'Next bar',
      },
    },
  });
  await settle();
  assert.equal(h.sync.session?.snapshot.metadata?.currentVenueName, 'Next bar');
  h.sync.setActive(false);
  const reloaded = new SharedQueueSync(() => {}, h.deps);
  await reloaded.hydrate();
  assert.equal(reloaded.readonly, true);
  assert.equal(reloaded.session?.memberToken, undefined);
  const count = h.requests.length;
  await reloaded.join(viewToken, 'Do not rename');
  assert.equal(h.requests.length, count);
  assert.equal(reloaded.session?.memberName, 'View only');
  await reloaded.leave();
  const reopened = new SharedQueueSync(() => {}, h.deps);
  await reopened.hydrate();
  assert.equal(reopened.savedGroups[0].invite, SHARED_BASE_URL + '/join#view=' + viewToken);
  await reopened.join(reopened.savedGroups[0].invite);
  assert.equal(reopened.readonly, true);
});

test('view-only guards reject every mutation before I/O or optimistic outbox changes, even before a snapshot GET', async () => {
  const initial: SharedSession = {
    token: viewToken,
    baseUrl: SHARED_BASE_URL,
    installationId: '',
    outbox: [],
    snapshot: snapshot(),
  };
  const h = harness(initial);
  await h.sync.hydrate();
  assert.equal(h.sync.readonly, true);
  const requests = h.requests.length;
  const immediate = [
    () => h.sync.operation({ type: 'remove', itemId: 'beer' }),
    () => h.sync.add(beer),
    () => h.sync.patch('beer', { note: 'blocked' }),
    () => h.sync.remove('beer'),
    () => h.sync.move('beer', 1),
  ];
  for (const mutate of immediate) assert.throws(mutate, /view-only/);
  const asynchronous = [
    () => h.sync.create([]),
    () => h.sync.renameMember('Blocked'),
    () => h.sync.startRatingRound('bar', 'Bar'),
    () => h.sync.voteRating('round', 5),
    () => h.sync.revealRatingRound('round'),
    () => h.sync.saveRoute('Route', {} as RoutePlan),
    () => h.sync.removeRoute('route'),
    () => h.sync.createViewLink(),
    () => h.sync.setCurrentBar('bar'),
    () => h.sync.setCurrentBar(null),
  ];
  for (const mutate of asynchronous) await assert.rejects(mutate, /view-only/);
  assert.equal(h.requests.length, requests);
  assert.equal(h.sync.pending, 0);
  assert.deepEqual(
    h.plans.at(-1),
    [{ ...beer, rank: undefined }].map(({ rank: _, ...item }) => item),
  );
});

test('editor view links are generated once, privately persisted and reused after leaving/reopening the editor group', async () => {
  const h = harness();
  await h.sync.hydrate();
  let sharePosts = 0;
  h.handle(async (url, input) => {
    const headers = input?.headers as Record<string, string>;
    assert.equal(headers.Authorization, 'Bearer ' + token);
    if (url.endsWith('/api/share')) {
      sharePosts++;
      assert.equal(input?.method, 'POST');
      return { viewToken } as unknown as QueueSnapshot;
    }
    assert.ok(url.endsWith('/api/queue'));
    assert.equal(input?.method, 'GET');
    assert.equal(headers['X-Queue-Member'], memberToken);
    return snapshot();
  });
  const [one, two] = await Promise.all([h.sync.createViewLink(), h.sync.createViewLink()]);
  assert.equal(one, SHARED_BASE_URL + '/join#view=' + viewToken);
  assert.equal(two, one);
  assert.equal(sharePosts, 1);
  assert.equal(h.sync.viewShareUrl, one);
  assert.equal((h.state.get('sharedSession') as SharedSession).viewToken, viewToken);
  assert.equal('viewToken' in h.sync.session!.snapshot, false);
  assert.equal(h.sync.shareUrl, SHARED_BASE_URL + '/join#session=' + token);
  const index = h.sync.savedGroups[0];
  assert.deepEqual(Object.keys(index).sort(), ['current', 'invite', 'label', 'memberName']);
  await h.sync.leave();
  const restored = new SharedQueueSync(() => {}, h.deps);
  await restored.hydrate();
  await restored.join(restored.savedGroups[0].invite);
  assert.equal(await restored.createViewLink(), one);
  assert.equal(sharePosts, 1);
});

test('editor current-bar requests send member authentication and apply name/clear snapshots', async () => {
  const h = harness();
  await h.sync.hydrate();
  let revision = 1;
  h.handle(async (url, input) => {
    assert.ok(url.endsWith('/api/presence'));
    assert.equal(input?.method, 'POST');
    assert.equal((input?.headers as Record<string, string>)['X-Queue-Member'], memberToken);
    const { venueId } = JSON.parse(input?.body as string);
    return {
      ...snapshot(++revision),
      metadata: {
        members: [{ id: 'host', name: 'Host' }],
        adminMemberId: 'host',
        rounds: [],
        routes: [],
        ...(venueId ? { currentVenueId: venueId, currentVenueName: 'The current bar' } : {}),
      },
    };
  });
  await h.sync.setCurrentBar('bar');
  assert.equal(h.sync.session?.snapshot.metadata?.currentVenueId, 'bar');
  assert.equal(h.sync.session?.snapshot.metadata?.currentVenueName, 'The current bar');
  await h.sync.setCurrentBar(null);
  assert.equal(h.sync.session?.snapshot.metadata?.currentVenueId, undefined);
  assert.equal(h.sync.session?.snapshot.metadata?.currentVenueName, undefined);
  assert.equal(h.sync.pending, 0);
});

test('cutover clears retired sessions, credentials and pending edits and restores the personal queue without networking', async () => {
  for (const base of [
    'https://gautesbeercorner.stef-mue02.chatgpt.site',
    'https://stef-laptop.tail2c84a9.ts.net:10000',
    'https://example.convex.site',
  ]) {
    const old = session();
    old.baseUrl = base;
    old.outbox = [
      { id: 'discarded-old-edit', itemId: 'beer', type: 'patch', patch: { done: true } },
    ];
    const h = harness(old);
    h.state.set('sharedGroupIdentities', {
      [base + '#' + token]: { memberToken, adminToken, memberId: 'old-host' },
    });
    const personal = [{ ...beer, id: 'personal' }];
    h.state.set('personalPlan', personal);
    assert.deepEqual(await h.sync.hydrate(), personal);
    assert.equal(h.sync.session, null);
    assert.equal(h.sync.pending, 0);
    assert.equal(h.sync.status, 'personal');
    assert.equal(h.state.get('sharedSession'), null);
    assert.deepEqual(h.state.get('sharedGroupIdentities'), {});
    assert.deepEqual(h.sync.savedGroups, []);
    h.sync.setActive(true);
    await h.sync.sync();
    await h.advance(60000);
    assert.equal(h.requests.length, 0);
    assert.equal(h.sockets.length, 0);
    h.sync.setActive(false);
  }
});

test('cutover retains only Gaute saved groups across reloads and never imports old identities into a new group', async () => {
  const h = harness(null);
  h.state.set('sharedGroupIdentities', {
    ['https://gautesbeercorner.stef-mue02.chatgpt.site#' + token]: {
      memberToken,
      adminToken,
      memberId: 'retired',
    },
    [SHARED_BASE_URL + '#' + 'n'.repeat(43)]: {
      memberToken: 'p'.repeat(43),
      memberId: 'current',
      memberName: 'Current friend',
    },
  });
  await h.sync.hydrate();
  assert.equal(h.sync.savedGroups.length, 1);
  assert.equal(Object.keys(h.state.get('sharedGroupIdentities') as object).length, 1);
  h.handle(async (url, input) => {
    assert.equal(url, SHARED_BASE_URL + '/api/members');
    assert.equal((input?.headers as Record<string, string>)['X-Queue-Member'], undefined);
    assert.equal((input?.headers as Record<string, string>)['X-Queue-Admin'], undefined);
    return {
      memberToken: 'f'.repeat(43),
      memberId: 'fresh',
      snapshot: snapshot(),
    } as unknown as QueueSnapshot;
  });
  await h.sync.join(token, 'Fresh friend');
  assert.equal(h.sync.session?.memberId, 'fresh');
  assert.equal(h.sync.session?.adminToken, undefined);
  const reloaded = new SharedQueueSync(() => {}, h.deps);
  await reloaded.hydrate();
  const count = h.requests.length;
  await reloaded.join(token);
  assert.equal(h.requests.length, count);
  assert.equal(reloaded.session?.memberId, 'fresh');
});

test('retired session without personal backup becomes an empty personal queue', async () => {
  const old = session();
  old.baseUrl = 'https://retired.example';
  const h = harness(old);
  assert.deepEqual(await h.sync.hydrate(), []);
  assert.equal(h.sync.session, null);
  assert.equal(h.requests.length, 0);
});

test('capacity counts tombstones and rejected additions report failure without optimistic success', async () => {
  const initial = session();
  initial.snapshot.items = Array.from({ length: 300 }, (_, i) => ({
    ...beer,
    id: 'beer-' + i,
    rank: i,
    deleted: i < 10,
  }));
  const h = harness(initial);
  await h.sync.hydrate();
  assert.equal(h.sync.remainingSlots, 0);
  assert.equal(h.sync.add({ ...beer, id: 'duplicate' }), true);
  assert.equal(h.sync.add({ ...beer, id: 'extra', venueId: 'extra-bar' }), false);
  assert.equal(h.sync.pending, 0);
  assert.match(h.sync.error, /Queue limit/);
  h.sync.setActive(false);
});

test('offline beer counters persist per member and survive reconnecting without counting twice', async () => {
  const h = harness();
  await h.sync.hydrate();
  h.sync.countBeer(beer.id, 1);
  h.sync.countBeer(beer.id, 1);
  await settle();
  assert.equal(h.plans.at(-1)?.[0].beerCounts?.host, 2);
  const saved = h.state.get('sharedSession') as SharedSession;
  assert.equal(saved.outbox.length, 2);
  assert.equal(saved.outbox[0].memberId, 'host');
  const restored = new SharedQueueSync((plan) => h.plans.push(plan), h.deps);
  await restored.hydrate();
  assert.equal(h.plans.at(-1)?.[0].beerCounts?.host, 2);
  let remote = snapshot();
  const seen = new Set<string>();
  h.handle(async (_url, input) => {
    const operations = JSON.parse(String(input?.body || '{}')).operations || [];
    const fresh = operations.filter((op: { id: string }) => !seen.has(op.id));
    fresh.forEach((op: { id: string }) => seen.add(op.id));
    remote = applyOperations(remote, fresh);
    remote.revision += fresh.length;
    return remote;
  });
  restored.setActive(true);
  await settle();
  await restored.sync();
  assert.equal(restored.pending, 0);
  assert.equal(h.plans.at(-1)?.[0].beerCounts?.host, 2);
  restored.setActive(false);
});

test('drag reordering persists offline, preserves counters and syncs rank patches only', async () => {
  const initial = session();
  initial.snapshot = snapshot(1, [
    beer,
    { ...beer, id: 'b', venueId: 'bar-b', rank: 1 },
    { ...beer, id: 'c', venueId: 'bar-c', rank: 2 },
  ]);
  const h = harness(initial);
  await h.sync.hydrate();
  h.sync.countBeer('beer', 1);
  h.sync.reorderBar('bar', undefined, false);
  await settle();
  assert.deepEqual(
    h.plans.at(-1)?.map((x) => x.id),
    ['b', 'c', 'beer'],
  );
  assert.equal(h.plans.at(-1)?.[2].beerCounts?.host, 1);
  assert.ok(
    h.sync
      .session!.outbox.filter((x) => x.type === 'patch')
      .every((x) => Object.keys(x.patch!).join(',') === 'rank'),
  );
  const saved = h.state.get('sharedSession') as SharedSession;
  assert.equal(saved.outbox.length, 4);
  const resumed = harness(saved);
  await resumed.sync.hydrate();
  assert.deepEqual(
    resumed.plans.at(-1)?.map((x) => x.id),
    ['b', 'c', 'beer'],
  );
  resumed.handle(async (_url, input) => {
    const operations = input?.body ? JSON.parse(String(input.body)).operations : [];
    const next = applyOperations(resumed.sync.session!.snapshot, operations || []);
    return { ...next, revision: next.revision + 1 };
  });
  resumed.sync.setActive(true);
  await resumed.sync.sync();
  await settle();
  assert.equal(resumed.sync.pending, 0);
  assert.deepEqual(
    resumed.plans.at(-1)?.map((x) => x.id),
    ['b', 'c', 'beer'],
  );
  const viewer = harness({ ...initial, token: 'view.' + 'v'.repeat(43) });
  await viewer.sync.hydrate();
  assert.throws(() => viewer.sync.reorderBar('bar', undefined, false), /view-only/);
});

test('one-off membership cleanup updates the active identity without losing pending beer counts', async () => {
  const h = harness();
  await h.start();
  h.sync.setActive(false);
  h.sync.countBeer('beer', 1);
  await settle();
  const ws = h.sockets[0];
  h.sync.setActive(true);
  await settle();
  const live = h.sockets.at(-1)!;
  live.open();
  live.frame({
    type: 'snapshot',
    snapshot: {
      ...snapshot(10, [{ ...beer, beerCounts: { latest: 2 } }]),
      memberId: 'latest',
      metadata: {
        members: [{ id: 'latest', name: 'Stefan' }],
        adminMemberId: 'latest',
        rounds: [],
        routes: [],
      },
    },
  });
  await settle();
  assert.equal(h.sync.session?.memberId, 'latest');
  assert.equal(h.sync.session?.memberName, 'Stefan');
  assert.ok(h.sync.session?.outbox.every((op) => op.type !== 'drink' || op.memberId === 'latest'));
  assert.ok(ws.closed);
  h.sync.setActive(false);
});
