import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { transformSync } from 'esbuild';
import { makeFunctionReference } from 'convex/server';

function harness(activeOwner = true) {
  const clients: FakeClient[] = [];
  const values = new Map<string, unknown>([
    ['socialIdentity:https://gaute.beer', { kind: 'owned', personId: 'owner' }],
  ]);
  const actions: { name: string; args: any }[] = [];
  let work: () => Promise<unknown> = async () => ({ ok: true, version: 2 });
  class FakeClient {
    connection!: (state: { isWebSocketConnected: boolean }) => void;
    stopped = 0;
    authentications = 0;
    constructor() {
      clients.push(this);
    }
    setAuth() {
      ++this.authentications;
    }
    onUpdate() {
      return () => {
        ++this.stopped;
      };
    }
    subscribeToConnectionState(callback: FakeClient['connection']) {
      this.connection = callback;
      return () => {
        ++this.stopped;
      };
    }
    async action(ref: any, args: any) {
      actions.push({ name: String(ref[Symbol.for('functionName')]), args });
      return await work();
    }
    close() {}
  }
  const require = createRequire(new URL('../src/lib/social-auth-runtime.ts', import.meta.url));
  const module: any = { exports: {} };
  const code = transformSync(readFileSync('src/lib/social-auth-runtime.ts', 'utf8'), {
    loader: 'ts',
    format: 'cjs',
  }).code;
  new Function('require', 'module', 'exports', code)(
    (name: string) => {
      if (name === 'convex/browser') return { ConvexClient: FakeClient };
      if (name === './social-session')
        return {
          createGuestSessionCoordinator: () => ({
            connect: async () =>
              activeOwner
                ? { status: 'active', personId: 'owner', userId: 'owned-user' }
                : { status: 'recovery-required', reason: 'credential-lost' },
          }),
        };
      if (name === './storage')
        return {
          readState: async (key: string) => values.get(key) ?? null,
          writeState: async (key: string, value: unknown) => {
            values.set(key, value);
          },
        };
      return require(name);
    },
    module,
    module.exports,
  );
  const runtime = module.exports.createSocialAuthRuntime('https://gaute.beer', {
    getSession: async () => assert.fail('No identity mutation for connection observation'),
    createAnonymousSession: async () => assert.fail('No guest replacement'),
    token: async () => assert.fail('Mock does not request authentication'),
    hasCredential: () => false,
    assertHealthy() {},
  });
  const states: boolean[] = [];
  const watch = () =>
    runtime.watch(
      makeFunctionReference('groupPrivacy:snapshot'),
      {},
      () => {},
      () => {},
      (value: boolean) => states.push(value),
    );
  return {
    runtime,
    clients,
    states,
    watch,
    values,
    actions,
    setWork: (next: typeof work) => {
      work = next;
    },
  };
}

test('authenticated watches forward disconnect/reconnect and unsubscribe both observers', () => {
  const h = harness();
  const stop = h.watch();
  const client = h.clients[0];
  for (const connected of [true, false, true])
    client.connection({ isWebSocketConnected: connected });
  assert.deepEqual(h.states, [true, false, true]);
  stop();
  assert.equal(client.stopped, 2);
  client.connection({ isWebSocketConnected: false });
  assert.deepEqual(h.states, [true, false, true]);
});

test('a replaced runtime connection cannot change the new owner connection state', () => {
  const h = harness();
  h.watch();
  const old = h.clients[0];
  h.runtime.close();
  h.watch();
  const current = h.clients[1];
  old.connection({ isWebSocketConnected: false });
  assert.deepEqual(h.states, []);
  current.connection({ isWebSocketConnected: true });
  assert.deepEqual(h.states, [true]);
});

for (const active of [true, false])
  test(`retry ${active ? 'refreshes authenticated subscriptions in place' : 'keeps subscription authentication fenced when owner recovery is required'}`, async () => {
    const h = harness(active);
    h.watch();
    const client = h.clients[0];
    assert.equal(client.authentications, 1);
    const result = await h.runtime.connect();
    assert.equal(result.status, active ? 'active' : 'recovery-required');
    assert.equal(client.authentications, active ? 2 : 1);
    assert.equal(h.clients.length, 1);
    assert.equal(client.stopped, 0);
  });

test('game actions reuse the authenticated subscription connection without HTTP authentication per click', async () => {
  const h = harness();
  h.runtime.setPrepareGroups(async () => {});
  await h.runtime.connect();
  h.watch();
  for (let i = 0; i < 3; i++) {
    assert.deepEqual(
      await h.runtime.action(makeFunctionReference('games:act'), { action: 'answer' }),
      { ok: true, version: 2 },
    );
  }
  assert.equal(h.clients.length, 1);
  assert.equal(h.clients[0].authentications, 1);
  assert.equal(h.actions.length, 3);
  assert.ok(h.actions.every((action) => action.args.expectedPersonId === 'owner'));
});

for (const fence of ['transition', 'deletion', 'owner', 'closed'])
  test(`game actions reject a ${fence} fence before sending`, async () => {
    const h = harness();
    h.runtime.setPrepareGroups(async () => {});
    await h.runtime.connect();
    if (fence === 'transition') await h.runtime.prepareIdentityTransition('switch');
    if (fence === 'deletion')
      h.values.set('socialDeletion:https://gaute.beer', { operationId: 'deleting' });
    if (fence === 'owner')
      h.values.set('socialIdentity:https://gaute.beer', { kind: 'owned', personId: 'other' });
    if (fence === 'closed') {
      h.runtime.setPrepareGroups(async () => {
        h.runtime.close();
      });
    }
    await assert.rejects(
      h.runtime.action(makeFunctionReference('games:act'), { action: 'answer' }),
    );
    assert.equal(h.actions.length, 0);
  });

test('game responses cannot cross an identity change or connection replacement', async () => {
  const h = harness();
  h.runtime.setPrepareGroups(async () => {});
  await h.runtime.connect();
  let finish!: (value: unknown) => void;
  let sent!: () => void;
  const started = new Promise<void>((resolve) => {
    sent = resolve;
  });
  h.setWork(() => {
    sent();
    return new Promise((resolve) => {
      finish = resolve;
    });
  });
  const pending = h.runtime.action(makeFunctionReference('games:act'), { action: 'answer' });
  await started;
  h.runtime.close();
  finish({ ok: true });
  await assert.rejects(pending);
});
