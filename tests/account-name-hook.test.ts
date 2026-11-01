import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { transformSync } from 'esbuild';
import { privateRealm, webLocks } from './helpers/private-realms';
import * as accountName from '../src/lib/account-name';
import type { AccountNameProfile } from '../src/lib/account-name';
import type { GuestSessionState } from '../src/lib/social-session';

const code = transformSync(readFileSync('src/lib/use-account-name.ts', 'utf8'), {
  loader: 'ts',
  format: 'cjs',
}).code;
const origin = new URL(process.env.EXPO_PUBLIC_CONVEX_URL || 'https://gaute.beer').origin;
function mount(windowValue?: unknown) {
  const realm = privateRealm(webLocks());
  const state = new Map<string, unknown>([
    [`socialIdentity:${origin}`, { version: 1, kind: 'owned', personId: 'a' }],
    ['profile', { version: 1, displayName: 'Local name' }],
  ]);
  const read = async <T>(key: string) => structuredClone(state.get(key) ?? null) as T | null;
  const write = async (key: string, value: unknown) => {
    state.set(key, structuredClone(value));
  };
  realm.coordination.configurePrivateLocalStorage({ origin, read, write, lock: realm.lock });
  realm.coordination.bindPrivateLocalOwner('a');
  const mutations: unknown[] = [],
    renames: string[] = [];
  const backend = {
    mutation: async (_ref: unknown, args: unknown) => {
      mutations.push(args);
    },
  };
  const social = {
    enabled: true,
    state: null as GuestSessionState | null,
    busy: false,
    backend: null as typeof backend | null,
    transition: null,
  };
  const query = { data: undefined as { id: string; displayName?: string } | undefined, error: '' };
  const profile = {
    profile: { version: 1, displayName: 'Local name' } as AccountNameProfile,
    error: '',
    saveName: async (
      displayName: string,
      pendingSocialName?: AccountNameProfile['pendingSocialName'],
    ) => {
      profile.profile = {
        version: 1,
        displayName,
        ...(pendingSocialName ? { pendingSocialName } : {}),
      };
      await write('profile', profile.profile);
      schedule();
    },
  };
  const store = {
    shared: false,
    readonly: false,
    shareUrl: '',
    currentMemberId: '',
    memberName: '',
    renameMember: async (name: string) => {
      renames.push(name);
    },
  };
  const hooks: any[] = [];
  let index = 0,
    queued = false,
    alive = true;
  let current: ReturnType<typeof import('../src/lib/use-account-name').useAccountName>;
  const effects: (() => void)[] = [];
  const equal = (a: unknown[] | undefined, b: unknown[] | undefined) =>
    !!a && !!b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
  const schedule = () => {
    if (queued || !alive) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      if (alive) render();
    });
  };
  const react = {
    useState: (initial: unknown) => {
      const slot = index++;
      hooks[slot] ??= { value: initial };
      return [
        hooks[slot].value,
        (value: unknown) => {
          if (!Object.is(hooks[slot].value, value)) {
            hooks[slot].value = value;
            schedule();
          }
        },
      ];
    },
    useRef: (initial: unknown) => (hooks[index++] ??= { current: initial }),
    useCallback: (fn: unknown) => fn,
    useEffect: (fn: () => unknown, deps?: unknown[]) => {
      const slot = index++;
      if (hooks[slot] && equal(hooks[slot].deps, deps)) return;
      effects.push(() => {
        hooks[slot]?.cleanup?.();
        hooks[slot] = { deps, cleanup: fn() };
      });
    },
    useLayoutEffect: (fn: () => unknown, deps?: unknown[]) => react.useEffect(fn, deps),
  };
  const require = createRequire(import.meta.url);
  const module = {
    exports: {} as { useAccountName: typeof import('../src/lib/use-account-name').useAccountName },
  };
  new Function('require', 'module', 'exports', 'window', code)(
    (name: string) => {
      if (name === 'react') return react;
      if (name === './profile') return { useProfile: () => profile };
      if (name === './social-context')
        return { useSocial: () => social, useSocialQuery: () => query };
      if (name === './store') return { useStore: () => store };
      if (name === 'zustand/react/shallow') return { useShallow: (select: unknown) => select };
      if (name === './storage') return { readState: read };
      if (name === './backend-url') return { BACKEND_URL: origin };
      if (name === './identity-storage-lock') return { identityStorageLock: realm.lock };
      if (name === './private-local-coordination') return realm.coordination;
      if (name === './account-name') return accountName;
      if (name === './private-local-edits') return realm.edits;
      if (name.endsWith('/convex/_generated/api'))
        return { api: { people: { me: 'people:me', setName: 'people:setName' } } };
      return require(name);
    },
    module,
    module.exports,
    windowValue,
  );
  function render() {
    index = 0;
    current = module.exports.useAccountName();
    for (const effect of effects.splice(0)) effect();
  }
  render();
  return {
    social,
    query,
    profile,
    store,
    backend,
    mutations,
    renames,
    read,
    write,
    render,
    value: () => current,
    settle: async () => {
      for (let i = 0; i < 20; i++) await new Promise((done) => setImmediate(done));
    },
    close: () => {
      alive = false;
      for (const hook of hooks) hook?.cleanup?.();
    },
  };
}

test('native window without DOM events mounts, saves the selected name and cleans up', async (context) => {
  const h = mount({});
  context.after(h.close);
  h.social.backend = h.backend;
  h.social.state = { status: 'active', personId: 'a', userId: 'user' };
  h.query.data = { id: 'a', displayName: 'Android name' };
  h.render();
  await h.settle();
  assert.equal(h.value().ready, true);
  await h.value().saveName('Saved on Android');
  assert.deepEqual(h.mutations, [{ displayName: 'Saved on Android', _expectedPersonId: 'a' }]);
});

test('browser storage events still refresh the local name and unregister on unmount', async () => {
  const listeners = new Set<EventListener>();
  const browser = {
    addEventListener: (type: string, listener: EventListener) => {
      assert.equal(type, 'storage');
      listeners.add(listener);
    },
    removeEventListener: (type: string, listener: EventListener) => {
      assert.equal(type, 'storage');
      listeners.delete(listener);
    },
  };
  const h = mount(browser);
  try {
    h.social.state = { status: 'unavailable', reason: 'connection' };
    h.render();
    await h.settle();
    assert.equal(listeners.size, 1);
    await h.write('profile', { version: 1, displayName: 'Changed in another tab' });
    const event = Object.assign(new Event('storage'), { key: 'pils:profile' });
    for (const listener of listeners) listener(event);
    await h.settle();
    assert.equal(h.value().displayName, 'Changed in another tab');
  } finally {
    h.close();
  }
  assert.equal(listeners.size, 0);
});

test('actual name hook blocks automatic startup and reconnect while preserving offline known-owner editing', async (context) => {
  const h = mount();
  context.after(h.close);
  await h.settle();
  assert.equal(h.value().ready, false);
  await assert.rejects(h.value().saveName('During startup'), /still connecting/);
  h.social.busy = true;
  h.render();
  assert.equal(h.value().ready, false);
  h.social.busy = false;
  h.social.state = { status: 'unavailable', reason: 'connection' };
  h.render();
  await h.settle();
  assert.equal(h.value().ready, true);
  await h.value().saveName('Offline edit');
  await h.settle();
  assert.equal(h.value().displayName, 'Offline edit');
  assert.equal(h.value().pendingName, 'Offline edit');
  assert.deepEqual(h.mutations, []);
});

test('actual name hook saves the expected selected person and current group, skips read-only groups, and fences stale handlers', async (context) => {
  const h = mount();
  context.after(h.close);
  h.social.backend = h.backend;
  h.social.state = { status: 'active', personId: 'a', userId: 'user' };
  h.query.data = { id: 'a', displayName: 'Server name' };
  h.store.shared = true;
  h.store.shareUrl = 'group-a';
  h.store.currentMemberId = 'member-a';
  h.render();
  await h.settle();
  assert.equal(h.value().displayName, 'Server name');
  await h.value().saveName('Account edit');
  await h.settle();
  assert.deepEqual(h.mutations, [{ displayName: 'Account edit', _expectedPersonId: 'a' }]);
  assert.deepEqual(h.renames, ['Account edit']);
  h.store.readonly = true;
  h.render();
  await h.value().saveName('Read only');
  assert.deepEqual(h.renames, ['Account edit']);
  const stale = h.value().saveName;
  h.social.state = { status: 'active', personId: 'b', userId: 'user' };
  h.query.data = { id: 'b', displayName: 'Named destination' };
  await h.write(`socialIdentity:${origin}`, { version: 1, kind: 'owned', personId: 'b' });
  await h.write('profile', { version: 1, displayName: 'Named destination' });
  h.render();
  await h.settle();
  assert.equal(h.value().displayName, 'Named destination');
  await assert.rejects(stale('Stale previous owner'), /selected profile changed/);
  assert.equal(h.mutations.length, 2);
  assert.equal((await h.read<AccountNameProfile>('profile'))?.displayName, 'Named destination');
});
