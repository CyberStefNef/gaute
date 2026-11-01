import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { privateSyncVersions, type PrivateSyncVersion } from '../src/lib/private-sync-versions';
import { identityStorageLock } from '../src/lib/identity-storage-lock';
import type { PrivateSyncState } from '../src/lib/private-sync-state';

const key = 'privateSync:https://gaute.beer:owner:drafts';
const base = (appearance: 'light' | 'dark'): PrivateSyncState => ({
  version: 1,
  plan: [],
  favorites: [],
  audience: 'private',
  settings: { appearance, language: 'en', city: 'oslo', showRestrictedVenues: false },
});
function fixture(initial: unknown = null) {
  let value = structuredClone(initial),
    fail = false;
  const io = {
    read: async <T>() => structuredClone(value) as T | null,
    write: async (_key: string, next: unknown) => {
      if (!fail) value = structuredClone(next);
    },
  };
  return {
    io,
    rows: () => value as PrivateSyncVersion[],
    failWrites: () => {
      fail = true;
    },
  };
}

// Execute the real useSyncVersions hook; React rendering and storage are the only
// replaced boundaries. Recreating this runner simulates coordinator restart.
function mount(io: ReturnType<typeof fixture>['io']) {
  let state: unknown;
  const code = transformSync(readFileSync('src/components/private-sync-bridge.tsx', 'utf8'), {
    loader: 'tsx',
    jsx: 'automatic',
    format: 'cjs',
  }).code;
  const mocks: Record<string, unknown> = {
    '@/lib/backend-url': { BACKEND_URL: 'https://gaute.beer' },
    react: {
      createContext: () => ({}),
      useState: () => [
        state ?? null,
        (next: unknown) => {
          state = next;
        },
      ],
    },
    '@/lib/social-context': {
      useSocial: () => ({ state: { status: 'active', personId: 'owner' } }),
    },
    '@/lib/storage': { readState: io.read, writeState: io.write },
    '@/lib/identity-storage-lock': { identityStorageLock },
    '@/lib/private-local-edits': { privateLocalLock: () => 'private-local:https://gaute.beer' },
    '@/lib/private-sync-versions': { privateSyncVersions },
  };
  const module = {
    exports: {} as {
      useSyncVersions: () => {
        versions: PrivateSyncVersion[];
        refresh: () => Promise<void>;
        remove: (id: string) => Promise<void>;
      };
    },
  };
  new Function('require', 'module', 'exports', code)(
    (name: string) => mocks[name] ?? {},
    module,
    module.exports,
  );
  return () => module.exports.useSyncVersions();
}

test('the real saved-version hook removes one same-millisecond branch by ID and retains the other after restart', async (t) => {
  t.mock.method(Date, 'now', () => 42);
  const f = fixture();
  await privateSyncVersions(key, f.io).preserve(base('light'));
  await privateSyncVersions(key, f.io).preserve(base('dark'));
  assert.equal(f.rows()[0].savedAt, f.rows()[1].savedAt);
  assert.notEqual(f.rows()[0].id, f.rows()[1].id);
  const render = mount(f.io);
  await render().refresh();
  const [first, second] = render().versions;
  await render().remove(first.id);
  assert.deepEqual(f.rows(), [second]);
  const restart = mount(f.io);
  await restart().refresh();
  assert.deepEqual(restart().versions, [second]);
});

test('legacy colliding timestamps migrate to durable distinct IDs before exposure and remain stable through deletion/restart', async (t) => {
  t.mock.method(Date, 'now', () => 42);
  const f = fixture([
    { savedAt: 42, data: base('light') },
    { savedAt: 42, data: base('dark') },
  ]);
  const render = mount(f.io);
  await render().refresh();
  const [first, second] = render().versions;
  assert.notEqual(first.id, second.id);
  const restart = mount(f.io);
  await restart().refresh();
  assert.deepEqual(restart().versions, [first, second]);
  await restart().remove(second.id);
  const nextRestart = mount(f.io);
  await nextRestart().refresh();
  assert.deepEqual(nextRestart().versions, [first]);
});

test('failed ID migration exposes no unpersisted identities and failed removal never reports success', async () => {
  const legacy = [{ savedAt: 42, data: base('light') }];
  const f = fixture(legacy);
  f.failWrites();
  const render = mount(f.io);
  await assert.rejects(render().refresh(), /could not be verified/);
  assert.deepEqual(render().versions, []);
  assert.deepEqual(f.rows(), legacy);
  const saved = fixture();
  await privateSyncVersions(key, saved.io).preserve(base('light'));
  const remover = mount(saved.io);
  await remover().refresh();
  const row = remover().versions[0];
  saved.failWrites();
  await assert.rejects(remover().remove(row.id), /could not be verified/);
  assert.deepEqual(saved.rows(), [row]);
});
