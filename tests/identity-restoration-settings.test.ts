import test from 'node:test';
import assert from 'node:assert/strict';
import { mountStore } from './helpers/store-provider';
import { privateRealm, webLocks } from './helpers/private-realms';
import { identityTransitions } from '../src/lib/identity-transition';
import { privateSyncClient } from '../src/lib/private-sync-client';
import { encodePrivateSync, type PrivateSyncState } from '../src/lib/private-sync-state';
import { localIdentityExport } from '../src/lib/local-identity-export';

const origin = 'https://gaute.beer';
const ownerKey = `socialIdentity:${origin}`;
const transitionKey = `identityTransition:${origin}`;
const syncKey = (owner: string) => `privateSync:${origin}:${owner}`;
const archiveKey = (owner: string) => `identityLocal:${origin}:${owner}`;
const visitKey = (owner: string) => `${ownerKey}:visits:${owner}`;
const a: PrivateSyncState = {
  version: 1,
  plan: [],
  favorites: ['a'],
  settings: { appearance: 'light', language: 'en', city: 'oslo', showRestrictedVenues: false },
  audience: 'private',
};
const b: PrivateSyncState = {
  // Deliberately reverse the insertion order accepted from the provider.
  audience: 'friends',
  favorites: ['b'],
  settings: { showRestrictedVenues: true, city: 'lund', language: 'nb', appearance: 'dark' },
  plan: [],
  version: 1,
};
const tick = async () => {
  for (let i = 0; i < 12; ++i) await new Promise<void>((resolve) => setImmediate(resolve));
};
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
function fixture() {
  const values = new Map<string, unknown>([
    [ownerKey, { version: 1, personId: 'a', userId: 'user-a', kind: 'owned' }],
    ['plan', []],
    ['favoritePlaces', a.favorites],
    ...Object.entries({ ...a.settings, 'show-restricted-venues': false }).filter(
      ([key]) => key !== 'showRestrictedVenues',
    ),
  ]);
  const locks = webLocks();
  let write: ((key: string, value: unknown) => Promise<'skip' | void>) | undefined;
  const io = {
    read: async <T>(key: string) => structuredClone(values.get(key) ?? null) as T | null,
    write: async (key: string, value: unknown) => {
      if ((await write?.(key, value)) !== 'skip') values.set(key, structuredClone(value));
    },
  };
  const transitions = identityTransitions(origin, io);
  const clouds = new Map([
    ['a', structuredClone(a)],
    ['b', structuredClone(b)],
  ]);
  const cloudRevisions = new Map([
    ['a', 2],
    ['b', 2],
  ]);
  let destination = 'b';
  const runtime = {
    restoredGroupAccess: async () => [],
    pendingIdentityTransition: transitions.read,
    restoredPrivateState: async () => ({
      revision: cloudRevisions.get(destination) ?? 0,
      data: clouds.get(destination) ?? null,
      updatedAt: 2,
    }),
    mergedIdentityOrigins: async () => ({ origins: [], revision: 0 }),
  };
  function mount() {
    const realm = privateRealm(locks);
    const favorites = realm.favorites({
      read: () => io.read('favoritePlaces'),
      write: (value) => io.write('favoritePlaces', value),
      lock: realm.lock,
    });
    const store = mountStore({
      actualSettings: true,
      runtime: realm,
      favoriteStore: favorites,
      read: io.read,
      write: io.write,
      identityRuntime: runtime,
      finishIdentityTransition: async (owner, apply) => {
        assert.equal(owner, destination);
        await realm.lock(`private-local:${origin}`, () =>
          transitions.commit({ personId: owner, userId: `user-${owner}` }, apply),
        );
      },
    });
    return { realm, store };
  }
  async function prepare(owner: string, kind: 'switch' | 'merge' = 'switch') {
    destination = owner;
    await transitions.prepare(kind, (await io.read<{ personId: string }>(ownerKey))!.personId);
  }
  async function capture(): Promise<PrivateSyncState> {
    return {
      version: 1,
      plan: (await io.read('personalPlan')) ?? [],
      favorites: (await io.read('favoritePlaces')) ?? [],
      settings: {
        appearance: (await io.read('appearance')) ?? 'system',
        language: (await io.read('language')) ?? 'system',
        city: (await io.read('city')) ?? 'oslo',
        showRestrictedVenues: (await io.read('show-restricted-venues')) ?? false,
      },
      audience:
        (await io.read<{ audiencePreference: PrivateSyncState['audience'] }>(visitKey(destination)))
          ?.audiencePreference ?? 'private',
    };
  }
  function sync(realm: ReturnType<typeof privateRealm>) {
    const uploads: PrivateSyncState[] = [];
    const client = privateSyncClient({
      read: () => io.read(syncKey(destination)),
      write: (value) => io.write(syncKey(destination), value),
      capture,
      apply: async () => assert.fail('Unexpected cloud replacement'),
      preserve: async () => {},
      remote: runtime.restoredPrivateState,
      upload: async ({ data }) => {
        uploads.push(data);
        clouds.set(destination, structuredClone(data));
        const revision = (cloudRevisions.get(destination) ?? 0) + 1;
        cloudRevisions.set(destination, revision);
        return { revision };
      },
      unique: () => 'upload',
      lock: (work) =>
        realm.lock(`private-local:${origin}`, async () => {
          await realm.coordination.assertPrivateLocalOwner(destination);
          return work();
        }),
    });
    return { client, uploads };
  }
  return {
    values,
    io,
    transitions,
    clouds,
    mount,
    prepare,
    capture,
    sync,
    setWrite: (fn?: typeof write) => {
      write = fn;
    },
  };
}

test('actual restoration, settings providers, StoreProvider and client retain saved and unsynced owner preferences through A → B → A', async (t) => {
  const f = fixture(),
    first = f.mount();
  t.after(first.store.close);
  await tick();
  // The archive must drain an ordinary setter which has not reached storage yet.
  first.store.appearance.setPreference('system');
  first.store.language.setPreference('system');
  first.store.value.setCity('gothenburg');
  first.store.value.setShowRestrictedVenues(true);
  await first.store.value.archiveIdentity(origin, 'a');
  const editedA = {
    appearance: 'system',
    language: 'system',
    city: 'gothenburg',
    showRestrictedVenues: true,
  };
  assert.deepEqual((f.values.get(archiveKey('a')) as any).settings, editedA);
  await f.prepare('b');
  await first.store.restore('b');
  await tick();
  assert.deepEqual((await f.capture()).settings, b.settings);
  const cleanB = f.sync(first.realm);
  await cleanB.client.load();
  await cleanB.client.sync();
  assert.equal(cleanB.client.getSnapshot().conflict, false);
  assert.equal(
    cleanB.uploads.length,
    0,
    'Restoration baseline must use the runtime canonical encoder',
  );
  assert.equal((f.values.get(syncKey('b')) as any).baseline, encodePrivateSync(b));
  first.store.appearance.setPreference('light');
  first.store.language.setPreference('en');
  first.store.value.setCity('oslo');
  first.store.value.setShowRestrictedVenues(false);
  await first.store.value.archiveIdentity(origin, 'b');
  await f.prepare('a');
  await first.store.restore('a');
  await tick();
  assert.deepEqual((await f.capture()).settings, editedA);
  assert.equal(first.store.appearance.preference, 'system');
  assert.equal(first.store.language.preference, 'system');
  await first.store.value.archiveIdentity(origin, 'a');
  await f.prepare('b');
  await first.store.restore('b');
  const restarted = f.mount();
  t.after(restarted.store.close);
  await tick();
  assert.deepEqual((await f.capture()).settings, a.settings);
  const dirtyB = f.sync(restarted.realm);
  await dirtyB.client.load();
  await dirtyB.client.sync();
  assert.equal(dirtyB.uploads.length, 1);
  assert.deepEqual(
    dirtyB.uploads[0].settings,
    a.settings,
    'B retains its own unsynced preferences',
  );
  const exported = await localIdentityExport(origin, 'b', [], { readState: f.io.read });
  assert.deepEqual((exported[0].localArchive as any).settings, a.settings);
});

for (const kind of ['switch', 'merge'] as const) {
  test(`${kind} rejects an unsupported archive without changing private data or upgrading it`, async (t) => {
    const f = fixture(),
      mounted = f.mount();
    t.after(mounted.store.close);
    await tick();
    const unsupported = { version: 1, plan: [], favorites: [], profile: null };
    f.values.set(archiveKey('b'), unsupported);
    await mounted.store.value.archiveIdentity(origin, 'a');
    await f.prepare('b', kind);
    const before = structuredClone(f.values);
    await assert.rejects(mounted.store.restore('b'), /Unsupported saved profile/);
    assert.deepEqual(f.values, before);
    assert.deepEqual(f.values.get(archiveKey('b')), unsupported);
    assert.ok(f.values.get(transitionKey));
  });
}

for (const [target, failure] of [
  ['profile', 'throw'],
  [ownerKey, 'throw'],
  [ownerKey, 'silent'],
  [transitionKey, 'throw'],
  [transitionKey, 'silent'],
] as const) {
  test(`existing merge conflict survives ${failure} ${target} completion failure and restart until explicit resolution`, async (t) => {
    const f = fixture(),
      mounted = f.mount();
    t.after(mounted.store.close);
    await tick();
    f.values.set(archiveKey('b'), {
      version: 1,
      plan: [],
      favorites: [],
      profile: null,
      settings: b.settings,
    });
    f.values.set(syncKey('b'), {
      version: 1,
      enabled: true,
      revision: 2,
      baseline: encodePrivateSync(b),
      conflict: true,
    });
    f.clouds.set('b', { ...b, audience: 'private' });
    await mounted.store.value.archiveIdentity(origin, 'a');
    await f.prepare('b', 'merge');
    f.setWrite(async (key, value) => {
      if (key !== target || (key === transitionKey && value !== null)) return;
      // Completion failures must never acknowledge a pre-existing review.
      assert.deepEqual((f.values.get(archiveKey('b')) as any).settings, b.settings);
      assert.equal((f.values.get(syncKey('b')) as any).conflict, true);
      if (failure === 'throw') throw Error('Completion write failed');
      return 'skip';
    });
    await assert.rejects(mounted.store.restore('b', 'Target'), /Completion|saved/);
    assert.ok(f.values.get(transitionKey));
    mounted.store.close();

    const restarted = f.mount();
    t.after(restarted.store.close);
    await tick();
    f.setWrite();
    await restarted.store.restore('b', 'Target');
    assert.equal(f.values.get(transitionKey), null);
    assert.equal((f.values.get(syncKey('b')) as any).conflict, true);
    // Even a new ordinary private edit must wait for the mandatory review.
    await restarted.store.value.replaceFavorites(['retained-local-favorite']);
    restarted.store.close();
    const finalRestart = f.mount();
    t.after(finalRestart.store.close);
    await tick();
    const sync = f.sync(finalRestart.realm);
    await sync.client.load();
    await sync.client.enable();
    await sync.client.sync();
    assert.equal(sync.client.getSnapshot().conflict, true);
    assert.equal(sync.uploads.length, 0);
    await sync.client.resolve('local');
    assert.equal(sync.client.getSnapshot().conflict, false);
    assert.equal(sync.uploads.length, 1);
    assert.deepEqual(sync.uploads[0].favorites, ['retained-local-favorite']);
    await sync.client.sync();
    assert.equal(sync.uploads.length, 1);
  });
}

for (const [localRestricted, cloudRestricted] of [
  [true, false],
  [false, true],
  [true, true],
]) {
  test(`merge retains unsynced target preferences through restart, sync and archival (${localRestricted}/${cloudRestricted} visibility)`, async (t) => {
    const f = fixture(),
      mounted = f.mount();
    t.after(mounted.store.close);
    await tick();
    mounted.store.appearance.setPreference('system');
    mounted.store.language.setPreference('nb');
    mounted.store.value.setCity('gothenburg');
    mounted.store.value.setShowRestrictedVenues(localRestricted);
    await mounted.store.value.archiveIdentity(origin, 'a');
    f.values.set(visitKey('a'), {
      version: 1,
      revision: 0,
      entries: [],
      pending: [],
      audiencePreference: 'friends',
    });
    const cloud: PrivateSyncState = {
      ...a,
      plan: [
        {
          id: 'merged-stop',
          city: 'oslo',
          currency: 'NOK',
          kind: 'bar',
          venueId: 'pub',
          venue: 'Pub',
          beer: '',
          price: 0,
          ml: 0,
          done: false,
          note: '',
          condition: '',
          addedAt: '2026-10-23',
        },
      ],
      audience: 'friends',
      settings: { ...a.settings, showRestrictedVenues: cloudRestricted },
    };
    f.clouds.set('a', cloud);
    await f.prepare('a', 'merge');
    await mounted.store.restore('a');
    const wanted = {
      appearance: 'system',
      language: 'nb',
      city: 'gothenburg',
      showRestrictedVenues: localRestricted && cloudRestricted,
    };
    assert.deepEqual((await f.capture()).settings, wanted);
    assert.deepEqual(
      (await f.capture()).plan,
      cloud.plan,
      'Merged plan still comes from the server',
    );
    assert.equal((await f.capture()).audience, 'private');
    assert.equal(
      (f.values.get(syncKey('a')) as any).baseline,
      encodePrivateSync(cloud),
      'Keep the actual cloud baseline, not a fictional acknowledgement of local changes',
    );
    assert.equal(f.values.get(transitionKey), null);
    mounted.store.close();
    const restarted = f.mount();
    t.after(restarted.store.close);
    await tick();
    const sync = f.sync(restarted.realm);
    await sync.client.load();
    await sync.client.sync();
    assert.equal(sync.uploads.length, 1);
    assert.deepEqual(sync.uploads[0].settings, wanted);
    assert.equal(sync.uploads[0].audience, 'private');
    await sync.client.sync();
    assert.equal(
      sync.uploads.length,
      1,
      'A subsequent synchronization does not replace or re-upload the preserved preferences',
    );
    await restarted.store.value.archiveIdentity(origin, 'a');
    assert.deepEqual((f.values.get(archiveKey('a')) as any).settings, wanted);
    const finalRestart = f.mount();
    t.after(finalRestart.store.close);
    await tick();
    assert.deepEqual((await f.capture()).settings, wanted);
  });
}

const targets = ['appearance', 'language', 'city', 'show-restricted-venues', visitKey('b')];
for (const target of targets) {
  test(`restoration awaits the actual delayed ${target} write while holding its origin fence`, async (t) => {
    const f = fixture(),
      mounted = f.mount();
    t.after(mounted.store.close);
    await tick();
    await mounted.store.value.archiveIdentity(origin, 'a');
    await f.prepare('b');
    const reached = deferred(),
      release = deferred();
    f.setWrite(async (key) => {
      if (key === target) {
        reached.resolve();
        await release.promise;
      }
    });
    let complete = false;
    const restore = mounted.store.restore('b').then(() => {
      complete = true;
    });
    await reached.promise;
    await tick();
    assert.equal(complete, false);
    assert.ok(f.values.get(transitionKey));
    assert.equal((f.values.get(ownerKey) as any).personId, 'a');
    assert.equal(f.values.get(syncKey('b')), undefined);
    release.resolve();
    await restore;
    assert.deepEqual(await f.capture(), b);
    assert.equal(f.values.get(transitionKey), null);
  });
  for (const failure of ['throw', 'silent'] as const) {
    test(`${failure} ${target} failure survives a full module restart and prevents premature owner/baseline acknowledgement`, async (t) => {
      const f = fixture(),
        mounted = f.mount();
      t.after(mounted.store.close);
      await tick();
      await mounted.store.value.archiveIdentity(origin, 'a');
      await f.prepare('b');
      f.setWrite(async (key) => {
        if (key !== target) return;
        if (failure === 'throw') throw Error('Disk unavailable');
        return 'skip';
      });
      await assert.rejects(mounted.store.restore('b'), /saved|verified|Disk/);
      assert.ok(f.values.get(transitionKey));
      assert.equal((f.values.get(ownerKey) as any).personId, 'a');
      assert.equal(f.values.get(syncKey('b')), undefined);
      mounted.store.close();
      const restarted = f.mount();
      t.after(restarted.store.close);
      await tick();
      const sync = f.sync(restarted.realm);
      await assert.rejects(sync.client.load(), /profile|transition/);
      await sync.client.sync();
      assert.equal(sync.uploads.length, 0);
      await assert.rejects(restarted.store.restore('b'), /saved|verified|Disk/);
      assert.ok(
        f.values.get(transitionKey),
        'Persistent failures must retain the fence, without retry-once assumptions',
      );
      f.setWrite();
      await restarted.store.restore('b');
      assert.equal(f.values.get(transitionKey), null);
      assert.deepEqual(await f.capture(), b);
      const recovered = f.sync(restarted.realm);
      await recovered.client.load();
      await recovered.client.sync();
      assert.equal(recovered.uploads.length, 0);
      assert.equal(recovered.client.getSnapshot().conflict, false);
    });
  }
}

test('a failed setting does not release the restoration lock while another setting is still writing', async (t) => {
  const f = fixture(),
    mounted = f.mount();
  t.after(mounted.store.close);
  await tick();
  await mounted.store.value.archiveIdentity(origin, 'a');
  await f.prepare('b');
  const reached = deferred(),
    release = deferred();
  f.setWrite(async (key) => {
    if (key === 'city') throw Error('City write failed');
    if (key === 'show-restricted-venues') {
      reached.resolve();
      await release.promise;
    }
  });
  let returned = false;
  const restoring = mounted.store.restore('b').catch((error: Error) => {
    returned = true;
    return error;
  });
  await reached.promise;
  await tick();
  assert.equal(returned, false);
  let acquired = false;
  const next = mounted.realm.lock(`private-local:${origin}`, async () => {
    acquired = true;
  });
  await tick();
  assert.equal(acquired, false);
  release.resolve();
  assert.match((await restoring).message, /City write failed/);
  await next;
  assert.ok(f.values.get(transitionKey));
});

test('name retry intent survives the actual archived A → B → A restoration without renaming the destination', async (t) => {
  const f = fixture(),
    mounted = f.mount();
  t.after(mounted.store.close);
  await tick();
  const pending = {
    version: 1,
    displayName: 'Offline A',
    pendingSocialName: { origin, personId: 'a' },
  };
  await f.io.write('profile', pending);
  await mounted.store.value.archiveIdentity(origin, 'a');
  await f.prepare('b');
  await mounted.store.restore('b', 'Named destination B');
  assert.deepEqual(await f.io.read('profile'), { version: 1, displayName: 'Named destination B' });
  await mounted.store.value.archiveIdentity(origin, 'b');
  await f.prepare('a');
  await mounted.store.restore('a', 'Live A');
  assert.deepEqual(await f.io.read('profile'), pending);
  assert.deepEqual((await f.io.read<any>(archiveKey('b'))).profile, {
    version: 1,
    displayName: 'Named destination B',
  });
});

test('merge restoration retains only its target owner’s pending name and preserves the source archive', async (t) => {
  const f = fixture(),
    mounted = f.mount();
  t.after(mounted.store.close);
  await tick();
  const source = {
    version: 1,
    displayName: 'Offline source',
    pendingSocialName: { origin, personId: 'a' },
  };
  const target = {
    version: 1,
    displayName: 'Offline target',
    pendingSocialName: { origin, personId: 'b' },
  };
  await f.io.write('profile', source);
  await mounted.store.value.archiveIdentity(origin, 'a');
  await f.io.write(archiveKey('b'), {
    version: 1,
    plan: [],
    favorites: [],
    settings: b.settings,
    profile: target,
  });
  await f.prepare('b', 'merge');
  await mounted.store.restore('b', 'Live target');
  assert.deepEqual(await f.io.read('profile'), target);
  assert.deepEqual((await f.io.read<any>(archiveKey('a'))).profile, source);
});
