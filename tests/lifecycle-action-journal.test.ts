import test from 'node:test';
import { seededBrowserStorage } from './browser-seed';
import { groupApi } from './group-harness';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { ConvexError } from 'convex/values';
import * as sessions from '../src/lib/shared-session-state';
import { SharedQueueSync, type SharedQueueDependencies } from '../src/lib/shared-queue';
import { GroupRequestError } from '../src/lib/group-client';
import { SHARED_BASE_URL, type SharedSession } from '../src/lib/shared-protocol';
import { database } from './convex-fixture';
import { routeFixture } from './route-fixture';

async function browser() {
  const db = database();
  const host = await db.queue.create('Host');
  const initial: SharedSession = {
    ...host,
    baseUrl: SHARED_BASE_URL,
    installationId: 'browser',
    memberName: 'Host',
    outbox: [],
  };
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
            throw new Error('IndexedDB unavailable');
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
  // Execute the production browser adapter against serialized IndexedDB transactions.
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
  const storage = seededBrowserStorage(module.exports, initial);
  let failResponse = false;
  const request: SharedQueueDependencies['request'] = async (method, credentials, input) => {
    const args = { ...credentials!, input };
    if (method === 'deleteMembership')
      return db.queue.deleteMembership(credentials!.token, credentials!);
    if (method === 'snapshot') return db.t.query(groupApi.snapshot, credentials!);
    let value;
    try {
      value = await db.t.mutation(groupApi[method as keyof typeof groupApi], args as never);
    } catch (error) {
      if (!(error instanceof ConvexError)) throw error;
      const data = error.data as { message: string; status: number };
      throw new GroupRequestError(
        data.message,
        data.status >= 500 || data.status === 429,
        data.status,
      );
    }
    if (failResponse) {
      failResponse = false;
      throw new GroupRequestError('Response lost after commit', true);
    }
    if (method === 'safety' && (input as { action?: string })?.action === 'report') return value;
    return db.t.query(groupApi.snapshot, credentials!);
  };
  const controller = async () => {
    const sync = new SharedQueueSync(() => {}, {
      readState: storage.readState,
      writeState: storage.writeState,
      persistSession: storage.persistSharedSession,
      request,
      subscribe: () => () => {},
      close() {},
    });
    await sync.hydrate();
    return sync;
  };
  const first = await controller();
  return {
    ...db,
    host,
    storage,
    first,
    controller,
    loseNextResponse: () => {
      failResponse = true;
    },
    failNextTransaction: () => {
      failTransaction = true;
    },
    snapshot: () => db.queue.get(host.token, host),
  };
}

test('a stale browser tab adopts a pending action, explicitly recovers it once, and cannot resurrect its acknowledgement', async () => {
  const h = await browser();
  const stale = await h.controller();
  h.loseNextResponse();
  await assert.rejects(() => h.first.saveRoute('Walk', routeFixture()), /lost/);
  assert.equal(h.first.pendingOnlineActions, 1);
  assert.equal(stale.pendingOnlineActions, 0);
  await stale.retryOnlineActions();
  assert.equal((await h.snapshot()).metadata.routes.length, 1);
  assert.equal((await h.controller()).pendingOnlineActions, 0);
  await h.first.flushForRestart();
  assert.equal(h.first.pendingOnlineActions, 0);
  assert.equal((await h.controller()).pendingOnlineActions, 0);
});

test('concurrent tabs preserve unrelated unfinished route and report actions through explicit recovery', async () => {
  const h = await browser();
  const other = await h.controller();
  h.loseNextResponse();
  await assert.rejects(() => h.first.saveRoute('Walk', routeFixture()), /lost/);
  h.loseNextResponse();
  await assert.rejects(
    () => other.reportContent({ target: 'group', targetId: '', reason: 'spam' }),
    /lost/,
  );
  const restored = await h.controller();
  assert.equal(restored.pendingOnlineActions, 2);
  const receiptsBefore = await h.t.run((ctx) => ctx.db.query('operations').collect());
  await restored.retryOnlineActions();
  assert.equal(restored.pendingOnlineActions, 0);
  assert.equal((await h.snapshot()).metadata.routes.length, 1);
  assert.equal((await h.t.run((ctx) => ctx.db.query('contentReports').collect())).length, 1);
  assert.equal(
    (await h.t.run((ctx) => ctx.db.query('operations').collect())).length,
    receiptsBefore.length,
  );
  await Promise.all([h.first.flushForRestart(), other.flushForRestart()]);
  assert.equal((await h.controller()).pendingOnlineActions, 0);
});

test('browser journal write failure prevents mutation and the same tab can explicitly recover after storage returns', async () => {
  const h = await browser();
  h.failNextTransaction();
  await assert.rejects(() => h.first.saveRoute('Walk', routeFixture()), /IndexedDB/);
  assert.equal((await h.snapshot()).metadata.routes.length, 0);
  assert.equal(h.first.pendingOnlineActions, 1);
  await h.first.retryOnlineActions();
  assert.equal((await h.snapshot()).metadata.routes.length, 1);
  assert.equal((await h.controller()).pendingOnlineActions, 0);
});

test('deletion in another tab revokes unfinished intent authority and prevents a stale retry from restoring it', async () => {
  const h = await browser();
  // Keep a peer so erasure revokes this member without deleting the group.
  const peer = await h.queue.member(h.host.token, { name: 'Peer' });
  h.loseNextResponse();
  await assert.rejects(() => h.first.saveRoute('Walk', routeFixture()), /lost/);
  const deleting = await h.controller();
  await deleting.deleteGroupIdentity(deleting.shareUrl);
  await assert.rejects(() => h.first.retryOnlineActions(), /deleted/);
  assert.equal(await h.storage.readState('convexSession'), null);
  assert.equal((await h.queue.get(h.host.token, peer)).metadata.routes.length, 0);
  assert.equal((await h.t.run((ctx) => ctx.db.query('operations').collect())).length, 0);
});

test('a permanently rejected action is discarded without losing an unrelated uncertain action', async () => {
  const h = await browser();
  h.loseNextResponse();
  await assert.rejects(() => h.first.saveRoute('Walk', routeFixture()), /lost/);
  await assert.rejects(() => h.first.voteRating('missing-round', 5), /not found/);
  assert.equal(h.first.pendingOnlineActions, 1);
  const restored = await h.controller();
  assert.equal(restored.pendingOnlineActions, 1);
  assert.equal(restored.session!.onlineActions![0].method, 'routes');
  await restored.retryOnlineActions();
  assert.equal((await h.snapshot()).metadata.routes.length, 1);
  assert.equal((await h.controller()).pendingOnlineActions, 0);
});

test('browser archive preserves unfinished actions across leaving, reload and reopening without copying acknowledged identity metadata', async () => {
  const h = await browser();
  const invite = h.first.shareUrl;
  h.loseNextResponse();
  await assert.rejects(() => h.first.saveRoute('Walk', routeFixture()), /lost/);
  await h.first.leave();
  const restored = await h.controller();
  assert.equal(restored.session, null);
  await restored.join(invite);
  assert.equal(restored.pendingOnlineActions, 1);
  await restored.retryOnlineActions();
  await restored.leave();
  const again = await h.controller();
  await again.join(invite);
  assert.equal(again.pendingOnlineActions, 0);
  assert.equal((await h.snapshot()).metadata.routes.length, 1);
});
