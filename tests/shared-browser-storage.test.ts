import test from 'node:test';
import { seededBrowserStorage } from './browser-seed';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import * as sessions from '../src/lib/shared-session-state';
import { SharedQueueSync, type SharedQueueDependencies } from '../src/lib/shared-queue';
import { GroupRequestError, type GroupBackend } from '../src/lib/group-client';
import { QueueError } from '../convex/error';
import { database } from './convex-fixture';
import { createAppStore, sharedState } from '../src/lib/app-state';
import {
  SHARED_BASE_URL,
  applyOperations,
  inviteUrl,
  type QueueOperation,
  type SharedSession,
} from '../src/lib/shared-protocol';

const initial = (): SharedSession => ({
  baseUrl: SHARED_BASE_URL,
  token: 't'.repeat(43),
  memberToken: 'm'.repeat(43),
  memberId: 'host',
  memberName: 'Host',
  installationId: 'device',
  outbox: [],
  snapshot: {
    revision: 1,
    items: [
      {
        id: 'bar',
        venueId: 'bar',
        venue: 'Bar',
        beer: 'Beer',
        price: 60,
        ml: 500,
        done: false,
        note: '',
        condition: '',
        addedAt: '2026-10-29',
        rank: 0,
      },
    ],
  },
});

function browser() {
  const local = new Map<string, string>();
  const records = new Map<string, unknown>();
  let transaction = Promise.resolve();
  let failTransaction = false;
  const idb = {
    createStore: (name: string) => name,
    get: async (key: string, store: string) => structuredClone(records.get(store + key)),
    set: async (key: string, value: unknown, store: string) => {
      records.set(store + key, structuredClone(value));
    },
    update: (key: string, change: (previous: any) => unknown, store: string) => {
      const task = transaction
        .catch(() => {})
        .then(() => {
          if (failTransaction) {
            failTransaction = false;
            throw new Error('IndexedDB write failed');
          }
          records.set(
            store + key,
            structuredClone(change(structuredClone(records.get(store + key)))),
          );
        });
      transaction = task;
      return task;
    },
  };
  const code = transformSync(readFileSync('src/lib/storage.web.ts', 'utf8'), {
    loader: 'ts',
    format: 'cjs',
  }).code;
  const module = { exports: {} as typeof import('../src/lib/storage.web') };
  new Function('require', 'module', 'exports', 'localStorage', code)(
    (id: string) => {
      if (id === 'idb-keyval') return idb;
      assert.equal(id, './shared-session-state');
      return sessions;
    },
    module,
    module.exports,
    {
      getItem: (key: string) => local.get(key) ?? null,
      setItem: (key: string, value: string) => local.set(key, value),
      removeItem: (key: string) => local.delete(key),
    },
  );
  let snapshot = initial().snapshot;
  const accepted = new Set<string>();
  const storage = seededBrowserStorage(module.exports, initial());
  const controller = (overrides: Partial<SharedQueueDependencies> = {}) =>
    new SharedQueueSync(() => {}, {
      readState: storage.readState,
      writeState: storage.writeState,
      persistSession: storage.persistSharedSession,
      replaceGroups: storage.replaceRememberedGroups,

      request: async (method, _credentials, input) => {
        if (method === 'deleteMembership') return { deleted: true };
        if (method === 'apply') {
          const fresh = (input as QueueOperation[]).filter((op) => !accepted.has(op.id));
          snapshot = { ...applyOperations(snapshot, fresh), revision: snapshot.revision + 1 };
          for (const op of fresh) accepted.add(op.id);
        }
        return { ...snapshot, acceptedOperationIds: [...accepted] };
      },
      subscribe: () => () => {},
      close() {},
      ...overrides,
    });
  return {
    controller,
    storage,
    local,
    records,
    failNextTransaction: () => {
      failTransaction = true;
    },
    snapshot: () => snapshot,
    accepted,
  };
}

test('a stale browser tab cannot erase another tab’s offline note or counter across reloads', async () => {
  const h = browser();
  const a = h.controller(),
    b = h.controller();
  await Promise.all([a.hydrate(), b.hydrate()]);
  a.patch('bar', { note: 'Saved offline' });
  a.countBeer('bar', 1);
  await a.flushForRestart();
  await b.flushForRestart();
  const reload = h.controller();
  await reload.hydrate();
  assert.equal(reload.pending, 2);
  assert.deepEqual(
    reload.session!.outbox.map((op) => op.id),
    a.session!.outbox.map((op) => op.id),
  );
});

test('simultaneous edits merge, acknowledged counters cannot reappear, and the latest snapshot survives', async () => {
  const h = browser();
  const a = h.controller(),
    b = h.controller();
  await Promise.all([a.hydrate(), b.hydrate()]);
  a.countBeer('bar', 1);
  b.countBeer('bar', 1);
  await Promise.all([a.flushForRestart(), b.flushForRestart()]);
  await b.flushForRestart();
  assert.equal(b.pending, 2);
  a.setActive(true);
  await a.sync();
  a.setActive(false);
  assert.equal(h.snapshot().items[0].beerCounts?.host, 2);
  await b.flushForRestart();
  assert.equal(b.pending, 0);
  b.setActive(true);
  await b.sync();
  b.setActive(false);
  const reload = h.controller();
  await reload.hydrate();
  assert.equal(reload.pending, 0);
  assert.equal(reload.session!.snapshot.items[0].beerCounts?.host, 2);
  assert.equal(h.accepted.size, 2);
});

test('saving a different active group preserves an earlier group’s pending operations', async () => {
  const h = browser();
  const a = h.controller(),
    b = h.controller();
  await Promise.all([a.hydrate(), b.hydrate()]);
  a.patch('bar', { note: 'Original group' });
  await a.flushForRestart();
  b.session = { ...initial(), token: 'other'.repeat(9) };
  b.patch('bar', { note: 'Other group' });
  await b.flushForRestart();
  const reload = h.controller();
  await reload.hydrate();
  assert.equal(reload.session!.token, b.session.token);
  await a.flushForRestart();
  const original = h.controller();
  await original.hydrate();
  assert.equal(original.pending, 1);
  assert.equal(original.session!.outbox[0].patch!.note, 'Original group');
});

test('deleted group snapshots and offline edits cannot be restored by another stale tab', async () => {
  const h = browser();
  const a = h.controller(),
    b = h.controller();
  await Promise.all([a.hydrate(), b.hydrate()]);
  a.patch('bar', { note: 'Private deleted content' });
  await a.flushForRestart();
  await a.deleteGroupIdentity(a.shareUrl);
  await assert.rejects(() => b.flushForRestart(), /identity was deleted/);
  assert.equal(await h.storage.readState('convexSession'), null);
  assert.deepEqual(await h.storage.readState('convexGroupIdentities'), {});
  const stored = JSON.stringify([...h.records.values()]);
  assert.equal(stored.includes(initial().token), false);
  assert.equal(stored.includes(initial().memberToken!), false);
  assert.equal(stored.includes('Private deleted content'), false);
});

test('switching identity hides the previous groups and switching back restores them', async () => {
  const h = browser();
  const a = h.controller();
  await a.hydrate();
  await a.flushForRestart();
  const archived = {
    session: await h.storage.readState<SharedSession>('convexSession'),
    groups: (await h.storage.readState<Record<string, unknown>>('convexGroupIdentities')) ?? {},
  };
  assert.ok(Object.keys(archived.groups).length);
  await a.restoreIdentitySession(null, {});
  assert.equal(await h.storage.readState('convexSession'), null);
  assert.deepEqual(await h.storage.readState('convexGroupIdentities'), {});
  assert.deepEqual(a.savedGroups, []);
  await a.restoreIdentitySession(archived.session, archived.groups);
  assert.equal((await h.storage.readState<SharedSession>('convexSession'))?.token, initial().token);
  assert.deepEqual(
    Object.keys((await h.storage.readState('convexGroupIdentities')) as object),
    Object.keys(archived.groups),
  );
});

test('person deletion removes remembered group credentials from browser storage', async () => {
  const h = browser();
  const a = h.controller();
  await a.hydrate();
  await a.flushForRestart();
  await a.clearAfterPersonDeletion();
  assert.equal(await h.storage.readState('convexSession'), null);
  assert.deepEqual(await h.storage.readState('convexGroupIdentities'), {});
  const stored = JSON.stringify([...h.records.values()]);
  assert.equal(stored.includes(initial().memberToken!), false);
});

const viewerInvite = inviteUrl(SHARED_BASE_URL, 'view.' + 'b'.repeat(64) + '.' + 'v'.repeat(43));

function queueRequest(queue: ReturnType<typeof database>['queue']): GroupBackend['request'] {
  return async (method, credentials, input) => {
    try {
      if (method === 'prepareCreate') return await queue.prepareCreate();
      if (method === 'create') {
        const creation = input as { name: string; preparation: unknown };
        return await queue.create(creation.name, creation.preparation);
      }
      const { token, ...auth } = credentials!;
      if (method === 'snapshot') return await queue.get(token, auth);
      if (method === 'prepareJoin') return await queue.prepareJoin(token);
      if (method === 'member') return await queue.member(token, input, auth);
      if (method === 'apply') return await queue.apply(token, input, auth);
      if (method === 'deleteMembership') return await queue.deleteMembership(token, auth);
      throw new Error('Unexpected request: ' + method);
    } catch (error) {
      if (error instanceof QueueError)
        throw new GroupRequestError(error.message, false, error.status, error.rejectedOperationIds);
      throw error;
    }
  };
}

function appStore(
  h: ReturnType<typeof browser>,
  shared: SharedQueueSync,
  readState = h.storage.readState,
) {
  const store = createAppStore({
    shared,
    readState,
    writeState: h.storage.writeState,
    record() {},
    profileName: () => 'Host',
    onAdd() {},
    planReadable: () => true,
    flushPlan: async () => {},
    flushVisibility: async () => {},
    setShowRestrictedVenues() {},
  });
  shared.setListener((plan) =>
    store.setState({ ...sharedState(shared), ...(plan ? { plan } : {}) }),
  );
  store.setState({ ready: true });
  return store;
}

for (const action of ['leaveShared', 'deleteGroupIdentity'] as const) {
  for (const failure of ['read', 'validation'] as const) {
    test(`${action} preserves the shared plan when personal-backup ${failure} fails`, async () => {
      const h = browser();
      let unavailable = failure === 'read';
      let deletions = 0;
      const a = h.controller({
        request: async () => {
          deletions++;
          return { deleted: true };
        },
      });
      const store = appStore(h, a, async <T>(key: string) => {
        if (key === 'personalPlan' && unavailable) throw new Error('Backup storage unavailable');
        return h.storage.readState<T>(key);
      });
      await h.storage.writeState('personalPlan', { malformed: true });
      await a.hydrate();
      const previous = a.session;
      const plan = store.getState().plan;
      const run = () =>
        action === 'leaveShared'
          ? store.getState().leaveShared()
          : store.getState().deleteGroupIdentity(a.shareUrl);
      await assert.rejects(run);
      assert.equal(a.session, previous);
      assert.equal(store.getState().shared, true);
      assert.equal(store.getState().plan, plan);
      assert.equal(deletions, 0, 'Validation completes before any irreversible membership removal');
      assert.equal(
        (await h.storage.readState<SharedSession>('convexSession'))!.token,
        previous!.token,
      );
      unavailable = false;
      const personal = [
        { ...initial().snapshot.items[0], id: 'personal', note: 'Keep my own note' },
      ];
      await h.storage.writeState('personalPlan', personal);
      await run();
      assert.equal(a.session, null);
      assert.equal(store.getState().shared, false);
      assert.equal(store.getState().plan[0].id, 'personal');
      assert.equal(store.getState().plan[0].note, 'Keep my own note');
    });
  }
}
test('delete-all can erase an unreadable personal backup without restoring it', async () => {
  const h = browser();
  const a = h.controller();
  const store = appStore(h, a);
  await h.storage.writeState('personalPlan', { malformed: true });
  await a.hydrate();
  await store.getState().deleteAllGroupData();
  assert.equal(a.session, null);
  assert.deepEqual(store.getState().plan, []);
  assert.deepEqual(await h.storage.readState('personalPlan'), []);
});
test('a repeated leave preserves personal edits made after the group transition', async () => {
  const h = browser();
  const a = h.controller();
  const store = appStore(h, a);
  await h.storage.writeState('personalPlan', [{ ...initial().snapshot.items[0], id: 'personal' }]);
  await a.hydrate();
  await store.getState().leaveShared();
  store.getState().toggle('personal');
  assert.equal(store.getState().plan[0].done, true);
  await store.getState().leaveShared();
  assert.equal(store.getState().plan[0].done, true);
});

for (const phase of [
  'creation request',
  'creation storage',
  'join request',
  'notification request',
] as const) {
  test(`personal edits during a pending ${phase} cancel activation and survive a retry`, async () => {
    const h = browser();
    const { queue } = database();
    const host =
      phase === 'join request' || phase === 'notification request'
        ? await queue.create('Other host')
        : null;
    if (phase === 'notification request' && host)
      await h.storage.writeState('convexGroupIdentities', {
        [SHARED_BASE_URL + '#' + host.token]: {
          memberToken: host.memberToken,
          memberId: host.memberId,
          memberName: 'Other host',
          notificationGroupId: host.snapshot.metadata.notificationGroupId,
        },
      });
    const request = queueRequest(queue);
    let release!: () => void;
    let started!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const writing = new Promise<void>((resolve) => {
      started = resolve;
    });
    let block = true;
    const a = h.controller({
      request: async (method, credentials, input) => {
        const result = await request(method, credentials, input);
        if (
          block &&
          ((phase === 'creation request' && method === 'create') ||
            (phase === 'join request' && method === 'member') ||
            (phase === 'notification request' && method === 'snapshot'))
        ) {
          block = false;
          started();
          await pending;
        }
        return result;
      },
      persistSession: async (state, changes) => {
        if (block && phase === 'creation storage' && state?.pendingCreate) {
          block = false;
          started();
          await pending;
        }
        return h.storage.persistSharedSession(state, changes);
      },
    });
    await a.hydrate();
    await a.leave();
    const store = appStore(h, a);
    store.setState({ plan: [initial().snapshot.items[0]] });
    const start = () =>
      phase === 'notification request' && host
        ? store.getState().openNotificationGroup(host.snapshot.metadata.notificationGroupId)
        : host
          ? store.getState().joinShared(inviteUrl(SHARED_BASE_URL, host.token), 'Guest')
          : store.getState().createShared('Host');
    const switching = start();
    await writing;
    assert.equal(a.session, null);
    assert.equal(store.getState().shared, false);
    store.getState().toggle('bar');
    release();
    await assert.rejects(switching, /changed|pending|switch/i);
    assert.equal(a.session, null);
    assert.equal(store.getState().plan[0].done, true);
    await start();
    assert.ok(a.session);
    if (phase === 'notification request') {
      await store.getState().leaveShared();
      assert.equal(store.getState().plan[0].id, 'bar');
      assert.equal(store.getState().plan[0].done, true);
    }
    if (!host) {
      a.setActive(true);
      await a.sync();
      a.setActive(false);
      const remote = await queue.get(a.shareUrl.split('session=')[1]);
      assert.equal(remote.items.length, 1);
      assert.equal(
        remote.items[0].done,
        true,
        'a canceled initial add must not override the updated plan',
      );
    }
  });
}

test('a failed leave keeps the store, controller and disk on the shared plan through edit and retry', async () => {
  const h = browser();
  let fail = false;
  const a = h.controller({
    persistSession: (state, changes) => {
      if (state === null && fail) return Promise.reject(new Error('Disk full'));
      return h.storage.persistSharedSession(state, changes);
    },
  });
  const personal = [{ ...initial().snapshot.items[0], id: 'personal', venue: 'Personal plan' }];
  await h.storage.writeState('personalPlan', personal);
  const store = createAppStore({
    shared: a,
    readState: h.storage.readState,
    writeState: h.storage.writeState,
    record() {},
    profileName: () => 'Host',
    onAdd() {},
    planReadable: () => true,
    flushPlan: async () => {},
    flushVisibility: async () => {},
    setShowRestrictedVenues() {},
  });
  a.setListener((plan) => store.setState({ ...sharedState(a), ...(plan ? { plan } : {}) }));
  await a.hydrate();
  store.setState({ ready: true });
  fail = true;
  await assert.rejects(() => store.getState().leaveShared(), /Disk full/);
  assert.equal(store.getState().shared, true);
  assert.ok(a.session);
  assert.equal((await h.storage.readState<SharedSession>('convexSession'))!.token, a.session.token);
  store.getState().toggle('bar');
  assert.equal(a.pending, 1);
  await a.flushForRestart();
  const restart = h.controller();
  await restart.hydrate();
  assert.equal(restart.pending, 1);
  fail = false;
  a.setActive(true);
  await a.sync();
  a.setActive(false);
  await store.getState().leaveShared();
  assert.equal(a.session, null);
  assert.equal(store.getState().shared, false);
  assert.equal(store.getState().plan.length, 1);
  assert.equal(store.getState().plan[0].id, personal[0].id);
  assert.equal(store.getState().plan[0].venue, personal[0].venue);
  assert.equal(await h.storage.readState('convexSession'), null);
});

test('edits made while the leave write is pending stay shared and cancel the switch', async () => {
  const h = browser();
  let release!: () => void;
  let started!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const writing = new Promise<void>((resolve) => {
    started = resolve;
  });
  const a = h.controller({
    persistSession: async (state, changes) => {
      if (!state) {
        started();
        await pending;
      }
      return h.storage.persistSharedSession(state, changes);
    },
  });
  await a.hydrate();
  const leaving = a.leave();
  await writing;
  assert.ok(a.session);
  a.patch('bar', { note: 'Edit during leave' });
  release();
  await assert.rejects(leaving, /Sync your pending changes/);
  assert.equal(a.pending, 1);
  const saved = await h.storage.readState<SharedSession>('convexSession');
  assert.equal(saved!.outbox[0].patch!.note, 'Edit during leave');
});

test('lost creation responses recover one group across restart with the initial plan and deletable credentials', async () => {
  const h = browser();
  const { queue, t } = database();
  const request = queueRequest(queue);
  let preparations = 0;
  let losses = 2;
  const network: GroupBackend['request'] = async (method, credentials, input) => {
    if (method === 'prepareCreate') preparations++;
    const result = await request(method, credentials, input);
    if (method === 'create' && losses-- > 0) throw new TypeError('Lost creation response');
    return result;
  };
  const a = h.controller({ request: network });
  await a.hydrate();
  await a.leave();
  const plan = [initial().snapshot.items[0]];
  for (let attempt = 0; attempt < 2; attempt++)
    await assert.rejects(() => a.create(plan, 'Private creator'), /Lost creation response/);
  assert.equal(a.session, null);
  const reload = h.controller({ request: network });
  await reload.hydrate();
  await reload.create(plan, 'Private creator');
  assert.equal(preparations, 1);
  assert.equal((await t.run((ctx) => ctx.db.query('groups').collect())).length, 1);
  assert.equal((await t.run((ctx) => ctx.db.query('members').collect())).length, 1);
  assert.equal(reload.pending, 1);
  reload.setActive(true);
  await reload.sync();
  reload.setActive(false);
  assert.equal(reload.pending, 0);
  assert.equal((await queue.get(reload.session!.token)).items.length, 1);
  await reload.deleteAllMemberships();
  for (const table of ['groups', 'members', 'groupCreations'] as const)
    assert.equal((await t.run((ctx) => ctx.db.query(table).collect())).length, 0);
});

test('deletion discovers a creation whose response was lost without first recovering it', async () => {
  const h = browser();
  const { queue, t } = database();
  const request = queueRequest(queue);
  const a = h.controller({
    request: async (method, credentials, input) => {
      const result = await request(method, credentials, input);
      if (method === 'create') throw new TypeError('Lost creation response');
      return result;
    },
  });
  await a.hydrate();
  await a.leave();
  await assert.rejects(() => a.create([], 'Private creator'), /Lost creation response/);
  const reload = h.controller({ request });
  await reload.hydrate();
  await reload.deleteAllMemberships();
  for (const table of ['groups', 'members', 'groupCreations'] as const)
    assert.equal((await t.run((ctx) => ctx.db.query(table).collect())).length, 0);
});

test('creation waits for durable credentials and recovers a failed active-session write', async () => {
  for (const failure of ['preparation', 'activation']) {
    const h = browser();
    const { queue, t } = database();
    const request = queueRequest(queue);
    let fail = true;
    let created = 0;
    const a = h.controller({
      request: async (method, credentials, input) => {
        const result = await request(method, credentials, input);
        if (method === 'prepareCreate' && fail && failure === 'preparation')
          h.failNextTransaction();
        if (method === 'create') created++;
        return result;
      },
      persistSession: async (state, changes) => {
        if (fail && failure === 'activation' && state?.pendingCreate) throw new Error('Disk full');
        return h.storage.persistSharedSession(state, changes);
      },
    });
    await a.hydrate();
    await a.leave();
    await assert.rejects(() => a.create([], 'Host'), /Disk full|IndexedDB/);
    assert.equal(a.session, null);
    assert.equal(created, failure === 'preparation' ? 0 : 1);
    fail = false;
    await a.create([], 'Host');
    assert.ok((await h.storage.readState<SharedSession>('convexSession'))?.memberId);
    assert.equal((await t.run((ctx) => ctx.db.query('groups').collect())).length, 1);
  }
});

test('a committed creation with a failed bookkeeping write is recognized on restart', async () => {
  const h = browser();
  const { queue, t } = database();
  const request = queueRequest(queue);
  let fail = true;
  const a = h.controller({
    request,
    persistSession: (state, changes) => {
      if (fail && state?.memberId && state.token !== initial().token && !state.pendingCreate)
        return Promise.reject(new Error('Bookkeeping failed'));
      return h.storage.persistSharedSession(state, changes);
    },
  });
  await a.hydrate();
  await a.leave();
  await a.create([], 'Host');
  const token = a.session!.token;
  assert.equal((await h.storage.readState<SharedSession>('convexSession'))!.pendingCreate, true);
  fail = false;
  const reload = h.controller({ request });
  await reload.hydrate();
  assert.equal(reload.session!.token, token);
  assert.equal(reload.session!.pendingCreate, undefined);
  await reload.leave();
  await reload.create([], 'A new evening');
  assert.notEqual(reload.session!.token, token);
  assert.equal((await t.run((ctx) => ctx.db.query('groups').collect())).length, 2);
});

test('a revoked preparation is forgotten before an explicit fresh creation retry', async () => {
  const h = browser();
  const { queue } = database();
  const request = queueRequest(queue);
  let revoke = true;
  const a = h.controller({
    request: async (method, credentials, input) => {
      if (method === 'create' && revoke) {
        revoke = false;
        const preparation = (input as { preparation: { token: string; memberToken: string } })
          .preparation;
        await queue.deleteMembership(preparation.token, preparation);
      }
      return request(method, credentials, input);
    },
  });
  await a.hydrate();
  await a.leave();
  await assert.rejects(() => a.create([], 'Host'), /preparation expired or was deleted/);
  await a.create([], 'Host');
  assert.ok(a.session!.memberId);
});

test('a browser restart after a lost join response recovers the durably prepared membership', async () => {
  const h = browser();
  const { queue } = database();
  const host = await queue.create('Host');
  const request = queueRequest(queue);
  let preparations = 0;
  let loseResponse = true;
  const network: GroupBackend['request'] = async (method, credentials, input) => {
    if (method === 'prepareJoin') preparations++;
    const result = await request(method, credentials, input);
    if (method === 'member' && loseResponse) {
      loseResponse = false;
      throw new TypeError('Response lost after commit');
    }
    return result;
  };
  const a = h.controller({ request: network });
  await a.hydrate();
  const invite = inviteUrl(SHARED_BASE_URL, host.token);
  await assert.rejects(() => a.join(invite, 'Guest'), /Response lost/);
  assert.equal(a.session!.token, initial().token);
  const saved = await h.storage.readState<Record<string, SharedSession>>('convexGroupIdentities');
  const pending = saved![SHARED_BASE_URL + '#' + host.token];
  assert.equal(pending.pendingJoin, true);
  assert.ok(pending.memberToken?.startsWith('join.'));
  const reload = h.controller({ request: network });
  await reload.hydrate();
  await reload.join(invite, 'Guest');
  assert.equal(preparations, 1);
  assert.equal(reload.session!.memberToken, pending.memberToken);
  assert.equal(reload.session!.pendingJoin, undefined);
  assert.deepEqual(
    reload.session!.snapshot.metadata!.members.map((member) => member.name),
    ['Host', 'Guest'],
  );
  assert.equal(
    (await queue.get(host.token, { memberToken: reload.session!.memberToken })).memberId,
    reload.session!.memberId,
  );
  await reload.deleteGroupIdentity(invite);
  const durable = JSON.stringify([...h.records.values()]);
  assert.equal(durable.includes(pending.memberToken!), false);
});

test('membership creation never starts until its prepared credential commits to storage', async () => {
  const h = browser();
  const { queue } = database();
  const host = await queue.create('Host');
  const request = queueRequest(queue);
  let creations = 0;
  const a = h.controller({
    request: async (method, credentials, input) => {
      const result = await request(method, credentials, input);
      if (method === 'prepareJoin') h.failNextTransaction();
      if (method === 'member') creations++;
      return result;
    },
  });
  await a.hydrate();
  await assert.rejects(() => a.join(inviteUrl(SHARED_BASE_URL, host.token), 'Guest'), /IndexedDB/);
  assert.equal(creations, 0);
  assert.equal((await queue.get(host.token)).metadata.members.length, 1);
});

test('deleting a join whose response was lost removes its recoverable member and pending credential', async () => {
  const h = browser();
  const { queue } = database();
  const host = await queue.create('Host');
  const request = queueRequest(queue);
  const a = h.controller({
    request: async (method, credentials, input) => {
      const result = await request(method, credentials, input);
      if (method === 'member') throw new TypeError('Lost response');
      return result;
    },
  });
  await a.hydrate();
  const invite = inviteUrl(SHARED_BASE_URL, host.token);
  await assert.rejects(() => a.join(invite, 'Guest'), /Lost response/);
  assert.equal((await queue.get(host.token)).metadata.members.length, 2);
  await a.deleteGroupIdentity(invite);
  assert.equal((await queue.get(host.token)).metadata.members.length, 1);
  assert.equal(
    a.savedGroups.some((group) => group.invite === invite),
    false,
  );
  assert.equal(JSON.stringify([...h.records.values()]).includes('join.'), false);
});

test('discarding an invalid restored operation keeps valid operations on the same item', async () => {
  const h = browser();
  const { queue } = database();
  const host = await queue.create('Host');
  const auth = { memberToken: host.memberToken };
  const item = initial().snapshot.items[0];
  await queue.apply(host.token, [{ id: 'seed', type: 'add', itemId: item.id, item }], auth);
  const a = h.controller({ request: queueRequest(queue) });
  await a.hydrate();
  a.session = { ...initial(), ...host, snapshot: await queue.get(host.token, auth), outbox: [] };
  // Simulate an operation restored from an older version with a now-invalid note.
  a.operation({ type: 'patch', itemId: item.id, patch: { note: 'x'.repeat(2001) } });
  a.countBeer(item.id, 1);
  await a.flushForRestart();
  a.setActive(true);
  await a.sync();
  assert.equal(a.rejectedChanges, 1);
  await a.discardRejectedChanges();
  a.setActive(false);
  assert.equal(a.pending, 0);
  assert.equal((await queue.get(host.token, auth)).items[0].beerCounts[host.memberId], 1);
});

test('an expired preparation can be explicitly retried without restoring its revoked credential', async () => {
  const h = browser();
  const { queue } = database();
  const host = await queue.create('Host');
  const request = queueRequest(queue);
  let expire = true;
  const a = h.controller({
    request: async (method, credentials, input) => {
      if (method === 'member' && expire) {
        expire = false;
        await queue.deleteMembership(host.token, {
          memberToken: (input as { joinToken: string }).joinToken,
        });
      }
      return request(method, credentials, input);
    },
  });
  await a.hydrate();
  const invite = inviteUrl(SHARED_BASE_URL, host.token);
  await assert.rejects(() => a.join(invite, 'Guest'), /join request expired/);
  await a.join(invite, 'Guest');
  assert.equal(a.session!.snapshot.metadata!.members.length, 2);
});

for (const action of ['remove', 'discard'] as const) {
  test(`a concurrent capacity rejection can be recovered by ${action} while preserving unrelated edits`, async () => {
    const h = browser();
    const { queue } = database();
    const host = await queue.create('Host');
    const auth = { memberToken: host.memberToken };
    const items = Array.from({ length: 299 }, (_, index) => ({
      ...initial().snapshot.items[0],
      id: 'bar-' + index,
      venueId: 'bar-' + index,
      rank: index,
    }));
    for (let offset = 0; offset < items.length; offset += 100)
      await queue.apply(
        host.token,
        items.slice(offset, offset + 100).map((item) => ({
          type: 'add',
          id: 'seed-' + item.id,
          itemId: item.id,
          item,
        })),
        auth,
      );
    const a = h.controller({ request: queueRequest(queue) });
    await a.hydrate();
    a.session = { ...initial(), ...host, snapshot: await queue.get(host.token, auth), outbox: [] };
    const last = { ...items[0], id: 'last', venueId: 'last' };
    await queue.apply(host.token, [{ type: 'add', id: 'last', itemId: 'last', item: last }], auth);
    const rejected = { ...items[0], id: 'too-many', venueId: 'too-many' };
    assert.equal(a.add(rejected), true);
    a.patch(rejected.id, { note: 'Depends on rejected addition' });
    a.patch(items[0].id, { note: 'Keep this unrelated edit' });
    await a.flushForRestart();
    a.setActive(true);
    await a.sync();
    a.setActive(false);
    assert.equal(a.rejectedChanges, 1);
    assert.equal(a.pending, 3);
    const reload = h.controller({ request: queueRequest(queue) });
    await reload.hydrate();
    assert.equal(reload.rejectedChanges, 1);
    if (action === 'remove') reload.remove(rejected.id);
    else await reload.discardRejectedChanges();
    reload.setActive(true);
    await reload.sync();
    reload.setActive(false);
    assert.equal(reload.pending, 0);
    assert.equal(reload.rejectedChanges, 0);
    const remote = await queue.get(host.token, auth);
    assert.equal(
      remote.items.find((item) => item.id === items[0].id)!.note,
      'Keep this unrelated edit',
    );
    assert.equal(
      remote.items.some((item) => item.id === rejected.id),
      false,
    );
    await reload.leave();
    assert.equal(reload.session, null);
    // Even the pre-recovery controller cannot resurrect discarded operations.
    await a.flushForRestart();
    assert.equal(a.pending, 0);
  });
}

for (const reloadBeforeReopening of [false, true]) {
  test(`a deleted viewer invite can be reopened ${reloadBeforeReopening ? 'after reload' : 'immediately'} without reviving stale tabs`, async () => {
    const h = browser();
    let a = h.controller();
    await a.hydrate();
    await a.join(viewerInvite);
    const generation = a.session!.storageGeneration;
    const stale = h.controller();
    await stale.hydrate();
    await a.deleteGroupIdentity(viewerInvite);
    assert.equal(await h.storage.readState('convexSession'), null);
    if (reloadBeforeReopening) {
      a = h.controller();
      await a.hydrate();
    }
    await a.join(viewerInvite);
    assert.ok(a.session!.storageGeneration);
    assert.notEqual(a.session!.storageGeneration, generation);
    await assert.rejects(() => stale.flushForRestart(), /identity was deleted/);
    const reopened = h.controller();
    await reopened.hydrate();
    assert.equal(reopened.readonly, true);
    assert.equal(reopened.session!.storageGeneration, a.session!.storageGeneration);
    assert.equal(reopened.savedGroups.filter((group) => group.invite === viewerInvite).length, 1);
    await reopened.deleteGroupIdentity(viewerInvite);
    await assert.rejects(() => a.flushForRestart(), /identity was deleted/);
    assert.equal(await h.storage.readState('convexSession'), null);
    const durable = JSON.stringify([...h.records.values()]);
    assert.equal(durable.includes(a.session!.token), false);
  });
}

test('switching away and back retains the saved viewer generation', async () => {
  const h = browser();
  const a = h.controller();
  await a.hydrate();
  await a.join(viewerInvite);
  const generation = a.session!.storageGeneration;
  await a.leave();
  await a.join(viewerInvite);
  assert.equal(a.session!.storageGeneration, generation);
});

test('an explicitly reopened viewer invite also recovers a stale controller from before deletion', async () => {
  const h = browser();
  const a = h.controller();
  await a.hydrate();
  await a.join(viewerInvite);
  const stale = h.controller();
  await stale.hydrate();
  const generation = stale.session!.storageGeneration;
  await a.deleteGroupIdentity(viewerInvite);
  await stale.join(viewerInvite);
  assert.notEqual(stale.session!.storageGeneration, generation);
  await stale.flushForRestart();
  const reload = h.controller();
  await reload.hydrate();
  assert.equal(reload.session!.storageGeneration, stale.session!.storageGeneration);
});

test('edits made while a join response is in flight remain in the previous group', async () => {
  const h = browser();
  const { queue } = database();
  const host = await queue.create('Host');
  const request = queueRequest(queue);
  let release!: () => void;
  let started!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const committed = new Promise<void>((resolve) => {
    started = resolve;
  });
  const a = h.controller({
    request: async (method, credentials, input) => {
      const result = await request(method, credentials, input);
      if (method === 'member') {
        started();
        await pending;
      }
      return result;
    },
  });
  await a.hydrate();
  const joining = a.join(inviteUrl(SHARED_BASE_URL, host.token), 'Guest');
  await committed;
  a.patch('bar', { note: 'Keep the edit made during joining' });
  release();
  await assert.rejects(joining, /Sync your pending changes/);
  await a.flushForRestart();
  assert.equal(a.session!.token, initial().token);
  assert.equal(a.pending, 1);
  assert.equal(
    (await h.storage.readState<SharedSession>('convexSession'))!.outbox[0].patch!.note,
    'Keep the edit made during joining',
  );
  const identities =
    await h.storage.readState<Record<string, SharedSession>>('convexGroupIdentities');
  const prepared = identities![SHARED_BASE_URL + '#' + host.token];
  assert.ok((await queue.get(host.token, { memberToken: prepared.memberToken })).memberId);
});

test('a failed join restores the previous active session and can be retried', async () => {
  const h = browser();
  let fail = true;
  const a = h.controller({
    persistSession: async (state, changes) => {
      if (fail && state?.token.startsWith('view.')) throw new Error('Disk full');
      return h.storage.persistSharedSession(state, changes);
    },
  });
  await a.hydrate();
  const previous = a.session;
  const status = a.status;
  await assert.rejects(() => a.join(viewerInvite), /Disk full/);
  assert.equal(a.session, previous);
  assert.equal(a.status, status);
  assert.equal((await h.storage.readState<SharedSession>('convexSession'))!.token, previous!.token);
  await a.flushForRestart();
  fail = false;
  await a.join(viewerInvite);
  const reload = h.controller();
  await reload.hydrate();
  assert.equal(reload.readonly, true);
});

test('deleting a viewer invite revokes all concurrently saved generations', async () => {
  const h = browser();
  const a = h.controller();
  await a.hydrate();
  await a.join(viewerInvite);
  const first = structuredClone(a.session!);
  const second = { ...first, storageGeneration: 'another-concurrent-join' };
  await h.storage.persistSharedSession(second, { added: [], accepted: [], forgotten: [] });
  await a.deleteGroupIdentity(viewerInvite);
  for (const stale of [first, second])
    await assert.rejects(
      () => h.storage.persistSharedSession(stale, { added: [], accepted: [], forgotten: [] }),
      /identity was deleted/,
    );
});

test('a queued save cannot reinsert an operation acknowledged while its first save resolves', async () => {
  const h = browser();
  let release!: () => void;
  let committed!: () => void;
  const paused = new Promise<void>((resolve) => {
    release = resolve;
  });
  const written = new Promise<void>((resolve) => {
    committed = resolve;
  });
  let block = true;
  const a = h.controller({
    persistSession: async (state, changes) => {
      const saved = await h.storage.persistSharedSession(state, changes);
      if (changes.added.length && block) {
        block = false;
        committed();
        await paused;
      }
      return saved;
    },
  });
  const b = h.controller();
  await Promise.all([a.hydrate(), b.hydrate()]);
  a.countBeer('bar', 1);
  await written;
  const queued = a.flushForRestart();
  b.setActive(true);
  await b.sync();
  b.setActive(false);
  release();
  await queued;
  const reload = h.controller();
  await reload.hydrate();
  assert.equal(reload.pending, 0);
  assert.equal(reload.session!.snapshot.items[0].beerCounts?.host, 1);
});

test('simultaneous saved-group identity writes merge without resurrecting deleted credentials', async () => {
  const h = browser();
  const key = SHARED_BASE_URL + '#' + initial().token;
  const otherKey = SHARED_BASE_URL + '#' + 'a'.repeat(43);
  await Promise.all([
    h.storage.writeState('convexGroupIdentities', {
      [key]: { memberName: 'First', memberToken: initial().memberToken },
    }),
    h.storage.writeState('convexGroupIdentities', {
      [otherKey]: { memberName: 'Second', memberToken: 'other' },
    }),
  ]);
  assert.equal(Object.keys((await h.storage.readState('convexGroupIdentities'))!).length, 2);
});

test('delete-all includes identities saved by another tab after hydration', async () => {
  const h = browser();
  const a = h.controller(),
    b = h.controller();
  await Promise.all([a.hydrate(), b.hydrate()]);
  b.session = { ...initial(), token: 'a'.repeat(43), memberToken: 'other-member' };
  await b.flushForRestart();
  await a.deleteAllMemberships();
  assert.deepEqual(await h.storage.readState('convexGroupIdentities'), {});
  assert.equal(await h.storage.readState('convexSession'), null);
  const stored = JSON.stringify([...h.records.values()]);
  assert.equal(stored.includes('other-member'), false);
});

test('failed durable writes retain newly generated operations until a successful retry', async () => {
  const h = browser();
  let fail = true;
  const a = h.controller({
    persistSession: async (state, changes) => {
      if (fail && changes.added.length) throw new Error('Disk full');
      return h.storage.persistSharedSession(state, changes);
    },
  });
  await a.hydrate();
  a.patch('bar', { note: 'Keep after failure' });
  await assert.rejects(() => a.flushForRestart(), /Disk full/);
  assert.equal(a.pending, 1);
  fail = false;
  await a.flushForRestart();
  const reload = h.controller();
  await reload.hydrate();
  assert.equal(reload.pending, 1);
  assert.equal(reload.session!.outbox[0].patch!.note, 'Keep after failure');
});

test('a fresh group after an ended evening uses the personal plan and keeps the previous group and history', async () => {
  const h = browser();
  const { queue } = database();
  const a = h.controller({ request: queueRequest(queue) });
  await a.hydrate();
  await a.leave();
  const store = appStore(h, a);
  const personal = { ...initial().snapshot.items[0], id: 'personal-stop' };
  store.setState({ plan: [personal] });
  await store.getState().createShared('Host');
  a.setActive(true);
  await a.sync();
  a.setActive(false);
  const previous = a.session!;
  await queue.apply(
    previous.token,
    [
      {
        id: 'group-only-stop',
        type: 'add',
        itemId: 'group-only-stop',
        item: { ...personal, id: 'group-only-stop' },
      },
    ],
    previous,
  );
  await queue.lifecycle(previous.token, { action: 'end', eveningRevision: 1 }, previous);
  a.setActive(true);
  await a.sync();
  a.setActive(false);
  assert.equal(store.getState().groupClosed, true);
  await store.getState().leaveShared();
  assert.deepEqual(
    store.getState().plan.map((item) => item.id),
    ['personal-stop'],
  );
  await store.getState().createShared('Host');
  a.setActive(true);
  await a.sync();
  a.setActive(false);
  assert.notEqual(a.session!.token, previous.token);
  assert.equal(store.getState().groupClosed, false);
  assert.deepEqual(
    store.getState().plan.map((item) => item.id),
    ['personal-stop'],
  );
  assert.ok(a.savedGroups.some((group) => group.invite.includes(previous.token)));
  const old = await queue.get(previous.token, previous);
  assert.ok(old.metadata!.eveningClosedAt);
  assert.deepEqual(old.items.map((item) => item.id).sort(), ['group-only-stop', 'personal-stop']);
});
