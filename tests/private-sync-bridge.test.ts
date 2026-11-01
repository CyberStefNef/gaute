import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { makeFunctionReference } from 'convex/server';
import { privateSyncClient } from '../src/lib/private-sync-client';
import { identityStorageLock } from '../src/lib/identity-storage-lock';
import { isCityId } from '../src/lib/cities';
import * as privateLocalEdits from '../src/lib/private-local-edits';
import { privateSyncDrains } from '../src/lib/private-sync-drains';
import { validatePrivateSync } from '../src/lib/private-sync-state';
import { mountStore } from './helpers/store-provider';
import * as privateLocalCoordination from '../src/lib/private-local-coordination';
import { privateRecoveryVersions } from '../src/lib/private-recovery-versions';
import { privateSyncVersions } from '../src/lib/private-sync-versions';

async function bridgeCase(
  context: TestContext,
  phase:
    | 'read'
    | 'preserve'
    | 'apply'
    | 'plan-edit'
    | 'clean'
    | 'rollback-once'
    | 'rollback-unverified'
    | 'rollback-persistent',
) {
  const integrated = phase.startsWith('rollback-');
  const code = transformSync(readFileSync('src/components/private-sync-bridge.tsx', 'utf8'), {
    loader: 'tsx',
    jsx: 'automatic',
    format: 'cjs',
  }).code;
  const base = {
    version: 1,
    plan:
      phase === 'plan-edit' || integrated
        ? [
            {
              id: 'local-item',
              kind: 'bar',
              venueId: 'test-venue',
              venue: 'Test place',
              beer: '',
              price: 0,
              ml: 0,
              done: false,
              note: '',
              condition: '',
              addedAt: '2026-10-23',
              sourceKind: 'imported',
            },
          ]
        : [],
    settings: {
      appearance: 'system',
      language: 'system',
      city: 'oslo',
      showRestrictedVenues: false,
    },
    audience: 'private',
    favorites: [],
  };
  const values = new Map<string, unknown>([
    [
      'privateSync:https://gaute.beer:profile-a',
      { version: 1, enabled: true, revision: 1, baseline: JSON.stringify(base) },
    ],
  ]);
  values.set('plan', structuredClone(base.plan));
  values.set('personalPlan', structuredClone(base.plan));
  values.set('socialIdentity:https://gaute.beer', { personId: 'profile-a' });
  let release!: () => void, reached!: () => void;
  const delayed = new Promise<void>((resolve) => {
    release = resolve;
  });
  const started = new Promise<void>((resolve) => {
    reached = resolve;
  });
  let writes = 0;
  let localPlan = structuredClone(base.plan);
  let favoriteWrites = 0;
  const order: string[] = [];
  const drains = privateSyncDrains();
  const backend = {
    query: async () => {
      if (phase === 'read') {
        reached();
        await delayed;
      }
      return {
        revision: 2,
        data: { ...base, plan: [], settings: { ...base.settings, appearance: 'dark' } },
        updatedAt: 2,
      };
    },
    mutation: async () => {
      throw Error('Unexpected upload');
    },
    getVisitJournal: () => ({
      getSnapshot: () => ({ audiencePreference: 'private' }),
      setAudiencePreference: async () => {
        writes++;
      },
    }),
    registerPrivateSyncStop: drains.register,
  };
  let social: { backend: typeof backend | null; state: { status: string; personId: string } } = {
    backend,
    state: { status: 'active', personId: 'profile-a' },
  };
  const store = {
    ready: true,
    favoritePlaces: [],
    city: 'oslo',
    showRestrictedVenues: false,
    flushSettings: async () => {},
    privatePlan: async () => localPlan,
    replacePrivatePlan: async (next: typeof localPlan) => {
      if (phase === 'apply') {
        reached();
        await delayed;
      }
      order.push('A plan write');
      localPlan = structuredClone(next);
      writes++;
    },
    replaceFavorites: async () => {
      if ((phase === 'plan-edit' || phase === 'clean') && favoriteWrites++ === 0) {
        reached();
        await delayed;
      }
      writes++;
    },
    setCity: () => {
      writes++;
    },
    setShowRestrictedVenues: () => {
      writes++;
    },
  };
  const appearance = {
    preference: 'system',
    flushPreference: async () => {},
    setPreference: (value: string, synchronized = false) => {
      const apply = () => {
        appearance.preference = value;
        writes++;
      };
      if (synchronized) apply();
      else
        privateLocalEdits.privateLocalEdit(apply, (data) => ({
          ...data,
          settings: { ...data.settings, appearance: value as 'light' | 'dark' | 'system' },
        }));
    },
  };
  const language = {
    preference: 'system',
    flushPreference: async () => {},
    setPreference: () => {
      writes++;
    },
  };
  let actualStore: ReturnType<typeof mountStore> | undefined;
  let liveClient: ReturnType<typeof privateSyncClient> | null = null;
  let hooks: any[] = [];
  let bridgeMounted = false;
  let index = 0,
    mounted = true,
    scheduled = false;
  let effects: (() => void)[] = [];
  const same = (a: unknown[] | undefined, b: unknown[] | undefined) =>
    !!a && !!b && a.length === b.length && a.every((value, i) => Object.is(value, b[i]));
  const schedule = () => {
    if (scheduled || !mounted) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      if (mounted) render();
    });
  };
  const react = {
    createContext: () => ({ Provider: Symbol('sync') }),
    useContext: () => null,
    useState: (initial: any) => {
      const slot = index++;
      if (!(slot in hooks))
        hooks[slot] = { value: typeof initial === 'function' ? initial() : initial };
      return [
        hooks[slot].value,
        (value: any) => {
          hooks[slot].value = typeof value === 'function' ? value(hooks[slot].value) : value;
          schedule();
        },
      ];
    },
    useRef: (initial: unknown) => {
      const slot = index++;
      return hooks[slot] ?? (hooks[slot] = { current: initial });
    },
    useEffect: (effect: () => (() => void) | undefined, deps: unknown[]) => {
      const slot = index++;
      if (hooks[slot] && same(hooks[slot].deps, deps)) return;
      effects.push(() => {
        hooks[slot]?.cleanup?.();
        hooks[slot] = { deps, cleanup: effect() };
      });
    },
    useSyncExternalStore: (_subscribe: unknown, get: () => unknown) => get(),
    useLayoutEffect: (effect: () => (() => void) | undefined, deps: unknown[]) => {
      react.useEffect(effect, deps);
    },
  };
  const mocks: Record<string, unknown> = {
    '@/lib/unique-id': { uniqueId: () => 'test-unique-id' },
    '@/lib/backend-url': { BACKEND_URL: 'https://gaute.beer' },
    react,
    'react/jsx-runtime': {
      jsx: (_type: unknown, props: any) => {
        liveClient = props.value;
        return null;
      },
    },
    'convex/server': { makeFunctionReference },
    '@/lib/appearance': { useAppTheme: () => appearance },
    '@/lib/language': { useTranslation: () => language },
    '@/lib/store': { useStore: () => actualStore?.value ?? store },
    'zustand/react/shallow': { useShallow: (select: unknown) => select },
    '@/lib/social-context': { useSocial: () => social },
    '@/lib/storage': {
      readState: async (key: string) => structuredClone(values.get(key) ?? null),
      writeState: async (key: string, value: unknown) => {
        if (phase === 'preserve' && key.endsWith(':drafts')) {
          reached();
          await delayed;
        }
        values.set(key, structuredClone(value));
      },
    },
    '@/lib/identity-storage-lock': { identityStorageLock },
    '@/lib/private-local-edits': privateLocalEdits,
    '@/lib/private-sync-client': { privateSyncClient },
    '@/lib/private-sync-state': { validatePrivateSync },
    '@/lib/private-recovery-versions': { privateRecoveryVersions },
    '@/lib/private-sync-versions': { privateSyncVersions },
    '@/lib/private-local-coordination': privateLocalCoordination,
    '@/lib/cities': { isCityId },
  };
  const module = { exports: {} as { PrivateSyncBridge: (props: { children: null }) => unknown } };
  new Function('require', 'module', 'exports', code)(
    (name: string) => {
      assert.ok(name in mocks, name);
      return mocks[name];
    },
    module,
    module.exports,
  );
  function render() {
    index = 0;
    effects = [];
    module.exports.PrivateSyncBridge({ children: null });
    for (const effect of effects) effect();
  }
  context.after(() => {
    mounted = false;
    release();
    for (const hook of hooks) hook?.cleanup?.();
    actualStore?.close();
  });
  const flush = async () => {
    for (let i = 0; i < 20; i++) await new Promise<void>((resolve) => setImmediate(resolve));
  };
  let failRollback = integrated;
  let blockRecovery = false;
  let recoveryReached!: () => void;
  let recoveryRelease!: () => void;
  let recoveryWait: Promise<void> | undefined;
  const mountActual = () =>
    mountStore({
      read: async (key) => structuredClone(values.get(key) ?? null),
      write: async (key, value) => {
        if (key === 'personalPlan' && (value as unknown[]).length > 0 && favoriteWrites > 0) {
          if (blockRecovery) {
            blockRecovery = false;
            recoveryReached();
            await recoveryWait;
          }
          if (failRollback) {
            if (phase === 'rollback-once' || phase === 'rollback-unverified') failRollback = false;
            if (phase === 'rollback-unverified') return;
            throw Error('Rollback disk failure');
          }
        }
        values.set(key, structuredClone(value));
      },
      replaceFavorites: async () => {
        if (favoriteWrites++ === 0) {
          reached();
          await delayed;
        }
      },
      onRender: () => {
        if (bridgeMounted) render();
      },
    });
  if (integrated) {
    actualStore = mountActual();
    await flush();
    assert.equal(actualStore.value.ready, true);
  }
  bridgeMounted = true;
  render();
  await started;
  let restore: Promise<void> | undefined;
  if (integrated) {
    assert.deepEqual(actualStore!.value.plan, [], 'The real store has installed the cloud plan');
    actualStore!.value.toggle('local-item');
  } else if (phase === 'plan-edit') {
    privateLocalEdits.privateLocalEdit(
      () => {
        localPlan = localPlan.map((row) =>
          row.id === 'local-item' ? { ...row, done: true } : row,
        );
      },
      (data) => ({
        ...data,
        plan: data.plan.map((row) => (row.id === 'local-item' ? { ...row, done: true } : row)),
      }),
    );
  } else if (phase === 'preserve') {
    appearance.setPreference('light');
  } else if (phase === 'clean') {
    // No concurrent edits: exercise a complete cloud install and checkpoint.
  } else {
    social = { backend: null, state: { status: 'active', personId: 'profile-a' } };
    render();
    restore = drains.stop().then(() =>
      identityStorageLock(privateLocalEdits.privateLocalLock('https://gaute.beer'), async () => {
        order.push('B restored');
      }),
    );
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.ok(!order.includes('B restored'));
  }
  release();
  await restore;
  await flush();
  if (integrated) {
    const key = 'privateSync:https://gaute.beer:profile-a';
    const record = () => values.get(key) as { revision: number; conflict?: boolean };
    const journal = () => values.get(key + ':recovery') as typeof base | null;
    assert.equal(record().revision, 1);
    assert.equal(record().conflict, true);
    assert.equal(journal()?.plan[0]?.done, true, 'The edited original is durable before rollback');
    assert.deepEqual(values.get('plan'), [], 'Rollback failed before restoring the plan');
    assert.match(
      liveClient!.getSnapshot().error,
      /Rollback disk failure|private plan could not be saved/,
    );
    const restart = async () => {
      mounted = false;
      bridgeMounted = false;
      for (const hook of hooks) hook?.cleanup?.();
      await drains.stop();
      actualStore!.close();
      actualStore = mountActual();
      await flush();
      hooks = [];
      mounted = true;
      bridgeMounted = true;
      render();
      await flush();
      await liveClient!.sync();
    };
    await restart();
    if (phase === 'rollback-persistent') {
      assert.deepEqual(actualStore!.value.plan, []);
      assert.equal(journal()?.plan[0]?.done, true);
      actualStore!.value.toggle('local-item');
      await flush();
      assert.equal(journal()?.plan[0]?.done, false, 'Edits during failed recovery remain durable');
      await restart();
      assert.equal(journal()?.plan[0]?.done, false);
      assert.equal(record().revision, 1);
      assert.equal(record().conflict, true);
      failRollback = false;
      blockRecovery = true;
      const recovering = new Promise<void>((resolve) => {
        recoveryReached = resolve;
      });
      recoveryWait = new Promise<void>((resolve) => {
        recoveryRelease = resolve;
      });
      const retry = liveClient!.sync();
      await recovering;
      actualStore!.value.toggle('local-item');
      actualStore!.value.countBeer('local-item', 1);
      recoveryRelease();
      await retry;
      await flush();
      assert.equal(liveClient!.getSnapshot().error, '', 'Recovery retry must finish');
      assert.equal(actualStore!.value.plan[0].beerCounts?.personal, 1);
    }
    assert.equal(liveClient!.getSnapshot().error, '', 'Recovery must finish without an error');
    assert.equal(actualStore!.value.plan[0]?.id, 'local-item');
    assert.equal(actualStore!.value.plan[0]?.done, true);
    assert.equal((values.get('plan') as typeof base.plan)[0]?.done, true);
    assert.ok(
      values.get(key + ':recoveryComplete'),
      'Only a complete restoration marks its immutable version complete',
    );
    assert.equal(record().revision, 1, 'Recovery cannot acknowledge cloud revision 2');
    assert.equal(record().conflict, true);
    await liveClient!.sync();
    assert.equal(liveClient!.getSnapshot().conflict, true);
    assert.equal(record().revision, 1);
    await drains.stop();
  } else if (phase === 'clean') {
    // Checksums can still be settling after the fixed render flush under load.
    // Await this in-flight apply, without resolving or retrying a conflict.
    if (liveClient!.getSnapshot().busy) await liveClient!.sync();
    assert.equal(liveClient!.getSnapshot().error, '');
    assert.equal(liveClient!.getSnapshot().busy, false);
    assert.equal(appearance.preference, 'dark');
    assert.equal(liveClient!.getSnapshot().conflict, false);
    assert.equal(liveClient!.getSnapshot().revision, 2);
    assert.ok(values.get('privateSync:https://gaute.beer:profile-a:recoveryComplete'));
  } else if (phase === 'read')
    assert.equal(writes, 0, 'A late response from A must not write into B through latest.current');
  else if (phase === 'preserve')
    assert.equal(
      appearance.preference,
      'light',
      'A user edit made during disk preservation must survive cloud apply',
    );
  else if (phase === 'plan-edit') {
    assert.equal(localPlan[0]?.id, 'local-item');
    assert.equal(
      localPlan[0]?.done,
      true,
      'The action must survive even though the cloud removed its target item',
    );
    assert.equal(
      (values.get('privateSync:https://gaute.beer:profile-a') as { conflict?: boolean }).conflict,
      true,
    );
  } else assert.deepEqual(order, ['A plan write', 'A plan write', 'B restored']);
}
test('the actual sync bridge rejects a retired profile response even when the new profile has identical local content', (context) =>
  bridgeCase(context, 'read'));
test('the actual sync bridge preserves an appearance edit during asynchronous version preservation', (context) =>
  bridgeCase(context, 'preserve'));
test('bridge cleanup retains the in-progress plan drain before restoration can start', (context) =>
  bridgeCase(context, 'apply'));
test('a plan edit during cloud replacement restores its original target and requires conflict review', (context) =>
  bridgeCase(context, 'plan-edit'));
test('the real store and bridge retain a toggle through one-shot rollback failure and process/coordinator restart', (context) =>
  bridgeCase(context, 'rollback-once'));
test('persistent rollback failure retains edits across restarts and edits arriving during recovery', (context) =>
  bridgeCase(context, 'rollback-persistent'));
test('a silently failed rollback remains fenced until verified restoration after restart', (context) =>
  bridgeCase(context, 'rollback-unverified'));
test('a complete cloud apply without concurrent edits clears recovery and acknowledges its revision', (context) =>
  bridgeCase(context, 'clean'));
