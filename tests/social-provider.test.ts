import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { createGuestSessionCoordinator } from '../src/lib/social-session';

const code = transformSync(readFileSync('src/lib/social-context.tsx', 'utf8'), {
  loader: 'tsx',
  jsx: 'automatic',
  format: 'cjs',
}).code;

function mount(
  context: TestContext,
  options: { saved?: boolean; lost?: boolean; enabled?: boolean; broken?: boolean } = {},
) {
  const prior = process.env.EXPO_PUBLIC_SOCIAL_ENABLED;
  process.env.EXPO_PUBLIC_SOCIAL_ENABLED = options.enabled === false ? '0' : '1';
  context.after(() => {
    if (prior === undefined) delete process.env.EXPO_PUBLIC_SOCIAL_ENABLED;
    else process.env.EXPO_PUBLIC_SOCIAL_ENABLED = prior;
  });
  const values = new Map<string, unknown>();
  let credential = options.saved ?? false,
    creations = 0,
    authClients = 0,
    mutations = 0;
  if (options.saved)
    values.set('owner', { version: 1, kind: 'owned', userId: 'user', personId: 'person' });
  if (options.lost) credential = false;
  const coordinator = createGuestSessionCoordinator({
    readCheckpoint: async () => {
      if (options.broken) throw Error('Unavailable');
      return values.get('owner') ?? null;
    },
    writeCheckpoint: async (value) => {
      values.set('owner', value);
    },
    hasCredential: () => credential,
    assertCredentialStorage: () => {},
    getSession: async () => (credential ? { userId: 'user' } : null),
    createAnonymousSession: async () => {
      creations++;
      credential = true;
    },
    ensureOwner: async () => 'person',
  });
  const backend = {
    preparePrivacy: async () => {},
    connect: coordinator.connect,
    close: () => {},
    flushPrivacy: async () => {},
    mutation: async () => {
      mutations++;
    },
  };
  const hooks: any[] = [];
  let index = 0,
    alive = true,
    queued = false,
    result: any;
  const pending: (() => void)[] = [];
  const same = (a: any[], b: any[]) =>
    a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
  const schedule = () => {
    if (queued || !alive) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      if (alive) render();
    });
  };
  const react = {
    createContext: () => ({ Provider: Symbol('Provider') }),
    useState: (initial: any) => {
      const slot = index++;
      hooks[slot] ??= { value: typeof initial === 'function' ? initial() : initial };
      return [
        hooks[slot].value,
        (next: any) => {
          hooks[slot].value = typeof next === 'function' ? next(hooks[slot].value) : next;
          schedule();
        },
      ];
    },
    useRef: (initial: any) => {
      const slot = index++;
      return (hooks[slot] ??= { current: initial });
    },
    useMemo: (fn: () => any, deps: any[]) => {
      const slot = index++;
      if (!hooks[slot] || !same(hooks[slot].deps, deps)) hooks[slot] = { value: fn(), deps };
      return hooks[slot].value;
    },
    useCallback: (fn: any, deps: any[]) => react.useMemo(() => fn, deps),
    useEffect: (fn: () => any, deps: any[]) => {
      const slot = index++;
      if (hooks[slot] && same(hooks[slot].deps, deps)) return;
      hooks[slot]?.cleanup?.();
      hooks[slot] = { deps };
      pending.push(() => {
        hooks[slot].cleanup = fn();
      });
    },
  };
  const module = { exports: {} as { SocialProvider: (props: any) => unknown } };
  const require = (name: string) => {
    if (name === 'react') return react;
    if (name === './backend-url') return { BACKEND_URL: 'https://gaute.beer' };
    if (name === 'react/jsx-runtime')
      return {
        jsx: (_type: any, props: any) => {
          result = props.value;
          return null;
        },
      };
    if (name === './social-auth-client')
      return {
        createSocialAuth: () => {
          authClients++;
          return backend;
        },
      };
    if (name === './storage') return { readState: async () => null };
    if (name === 'convex/server') return { makeFunctionReference: (value: string) => value };
    throw Error('Unexpected import: ' + name);
  };
  new Function('require', 'module', 'exports', code)(require, module, module.exports);
  function render() {
    index = 0;
    module.exports.SocialProvider({ children: null });
    for (const effect of pending.splice(0)) effect();
  }
  render();
  context.after(() => {
    alive = false;
    for (const hook of hooks) hook?.cleanup?.();
  });
  return {
    settle: async () => {
      for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
    },
    value: () => result,
    stats: () => ({ creations, authClients, mutations }),
  };
}

test('a fresh app establishes its private guest session without a connection action', async (context) => {
  const app = mount(context);
  await app.settle();
  assert.equal(app.value().state.status, 'active');
  assert.equal(app.value().state.personId, 'person');
  assert.ok(app.value().backend);
  assert.deepEqual(app.stats(), { creations: 1, authClients: 1, mutations: 0 });
});

test('automatic startup restores an existing guest and never replaces lost credentials', async (context) => {
  const app = mount(context, { saved: true, lost: true });
  await app.settle();
  assert.deepEqual(app.value().state, { status: 'recovery-required', reason: 'credentials-lost' });
  assert.equal(app.value().backend, null);
  assert.equal(app.stats().creations, 0);
});

test('automatic startup retains the saved guest rather than creating another', async (context) => {
  const app = mount(context, { saved: true });
  await app.settle();
  assert.equal(app.value().state.status, 'active');
  assert.equal(app.stats().creations, 0);
});

test('unreadable identity storage fails closed during automatic startup', async (context) => {
  const app = mount(context, { broken: true });
  await app.settle();
  assert.deepEqual(app.value().state, { status: 'unavailable', reason: 'storage' });
  assert.equal(app.stats().creations, 0);
});

test('the disabled feature does not initialize a social session', async (context) => {
  const app = mount(context, { enabled: false });
  await app.settle();
  assert.deepEqual(app.stats(), { creations: 0, authClients: 0, mutations: 0 });
  assert.equal(app.value().backend, null);
});
