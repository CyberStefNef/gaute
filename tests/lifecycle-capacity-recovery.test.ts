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
import { sharedState } from '../src/lib/app-state';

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
  const storage = seededBrowserStorage(module.exports, initial);
  let loseResponse = false;
  let routeMutations = 0;
  let beforeSubscribe: (() => Promise<void>) | undefined;
  let afterSubscribe: (() => Promise<void>) | undefined;
  const request: SharedQueueDependencies['request'] = async (method, credentials, input) => {
    if (method === 'snapshot') return db.t.query(groupApi.snapshot, credentials!);
    const subscribing =
      method === 'notifications' && (input as { action?: string })?.action === 'subscribe';
    if (subscribing) await beforeSubscribe?.();
    let result;
    try {
      if (method === 'routes') routeMutations++;
      result = await db.t.mutation(groupApi[method as keyof typeof groupApi], {
        ...credentials!,
        input,
      } as never);
    } catch (error) {
      if (!(error instanceof ConvexError)) throw error;
      const data = error.data as { message: string; status: number };
      throw new GroupRequestError(
        data.message,
        data.status >= 500 || data.status === 429,
        data.status,
      );
    }
    if (loseResponse) {
      loseResponse = false;
      throw new GroupRequestError('Lost committed route response', true);
    }
    const response =
      method === 'safety' ? result : await db.t.query(groupApi.snapshot, credentials!);
    if (subscribing) await afterSubscribe?.();
    return response;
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
  return {
    ...db,
    host,
    controller,
    storage,
    loseNextResponse: () => {
      loseResponse = true;
    },
    routeMutations: () => routeMutations,
    holdSubscribe: (
      stage: 'before commit' | 'after read',
      hold: (() => Promise<void>) | undefined,
    ) => {
      if (stage === 'before commit') beforeSubscribe = hold;
      else afterSubscribe = hold;
    },
  };
}

test('a cross-tab journal capacity rejection can drain durable actions without restarting or losing another tab’s intent', async () => {
  const h = await browser();
  const first = await h.controller();
  for (let index = 0; index < 19; index++) {
    h.loseNextResponse();
    await assert.rejects(() => first.saveRoute(`Walk ${index}`, routeFixture()), /Lost committed/);
  }
  const stale = await h.controller();
  assert.equal(stale.pendingOnlineActions, 19);
  h.loseNextResponse();
  await assert.rejects(
    () => first.saveRoute('Other tab final route', routeFixture()),
    /Lost committed/,
  );
  const durableIds = (await h.storage.readState<SharedSession>(
    'convexSession',
  ))!.onlineActions!.map((action) => action.id);
  assert.equal(durableIds.length, 20);
  const sent = h.routeMutations();
  await assert.rejects(
    () => stale.saveRoute('Rejected unsent route', routeFixture()),
    /unfinished online actions/,
  );
  assert.equal(
    h.routeMutations(),
    sent,
    'capacity rejection must happen before a new route mutation',
  );

  // This is the UI's advertised recovery action in the SAME controller that
  // lost the merge race. A reload would hide the rejected unsaved addition.
  await stale.retryOnlineActions();
  assert.equal(stale.pendingOnlineActions, 0);
  assert.equal((await h.controller()).pendingOnlineActions, 0);
  const snapshot = await h.queue.get(h.host.token, h.host);
  assert.equal(snapshot.metadata.routes.length, 20);
  assert.ok(snapshot.metadata.routes.some((route) => route.name === 'Other tab final route'));
  assert.ok(snapshot.metadata.routes.every((route) => route.name !== 'Rejected unsent route'));
  const receipts = await h.t.run((ctx) => ctx.db.query('operations').collect());
  assert.deepEqual(
    new Set(receipts.filter((receipt) => receipt.actionDigest).map((receipt) => receipt.key)),
    new Set(durableIds),
  );
  await first.flushForRestart();
  assert.equal(
    (await h.controller()).pendingOnlineActions,
    0,
    'the older tab cannot revive recovered actions',
  );
});

for (const stage of ['before commit', 'after read'] as const) {
  test(`browser opt-out wins over an older subscribe held ${stage}`, async () => {
    const h = await browser();
    const observer = await h.controller();
    let entered!: () => void, release!: () => void;
    const held = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const resume = new Promise<void>((resolve) => {
      release = resolve;
    });
    h.holdSubscribe(stage, async () => {
      entered();
      await resume;
    });
    const enabling = observer.enablePush('ExpoPushToken[ordering-token]', 'en');
    const completedEnable = enabling.then(
      () => undefined,
      () => undefined,
    );
    await held;
    const control = await h.controller();
    assert.equal(sharedState(control).pendingPushRegistration, true);
    assert.equal(sharedState(control).pushEnabled, false);
    await control.disablePush();
    assert.deepEqual(await h.t.run((ctx) => ctx.db.query('pushSubscriptions').collect()), []);
    release();
    await completedEnable;
    const restored = await h.controller();
    assert.equal(
      sharedState(restored).pushEnabled,
      false,
      'the delayed old callback cannot restore opt-in',
    );
    assert.deepEqual(
      await h.t.run((ctx) => ctx.db.query('pushSubscriptions').collect()),
      [],
      'the delayed old subscribe cannot restore server delivery authority',
    );
    await observer.flushForRestart();
    assert.equal(
      sharedState(await h.controller()).pushEnabled,
      false,
      'an ordinary stale-tab save cannot restore opt-in',
    );
  });
}

test('browser authority merges uncertain tokens from both tabs and stale saves cannot restore revoked tokens', async () => {
  const h = await browser();
  const first = await h.controller(),
    stale = await h.controller();
  for (const [control, token] of [
    [first, 'ExpoPushToken[uncertain-a]'],
    [stale, 'ExpoPushToken[uncertain-b]'],
  ] as const) {
    h.loseNextResponse();
    await assert.rejects(() => control.enablePush(token, 'en'), /Lost committed/);
  }
  await first.flushForRestart();
  const revoking = await h.controller();
  assert.equal(sharedState(revoking).pushEnabled, false);
  assert.equal(sharedState(revoking).pendingPushRegistration, true);
  assert.deepEqual(
    new Set(revoking.session?.pushTokens),
    new Set(['ExpoPushToken[uncertain-a]', 'ExpoPushToken[uncertain-b]']),
  );
  await revoking.disablePush();
  await Promise.all([first.flushForRestart(), stale.flushForRestart()]);
  const restored = await h.controller();
  assert.equal(sharedState(restored).pushEnabled, false);
  assert.equal(sharedState(restored).pendingPushRegistration, false);
  assert.deepEqual(restored.session?.pushTokens, []);
  assert.deepEqual(await h.t.run((ctx) => ctx.db.query('pushSubscriptions').collect()), []);
});
