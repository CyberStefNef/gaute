import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { transformSync } from 'esbuild';
import { makeFunctionReference } from 'convex/server';

function harness(activeOwner = true) {
  const clients: FakeClient[] = [];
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
      if (name === './storage') return { readState: async () => null, writeState: async () => {} };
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
  return { runtime, clients, states, watch };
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
