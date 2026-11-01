import test from 'node:test';
import assert from 'node:assert/strict';
import { mountStore } from './helpers/store-provider';
import { privateRealm, webLocks } from './helpers/private-realms';
import { privateSyncClient } from '../src/lib/private-sync-client';
import type { PrivateSyncState } from '../src/lib/private-sync-state';

const key = 'privateSync:https://gaute.beer:owner';
const item = {
  id: 'original',
  kind: 'bar' as const,
  venueId: 'pub',
  venue: 'Pub',
  beer: '',
  price: 0,
  ml: 0,
  done: false,
  note: '',
  condition: '',
  addedAt: '2026-10-23',
  sourceKind: 'imported' as const,
};
const base = (): PrivateSyncState => ({
  version: 1,
  plan: [item],
  settings: { appearance: 'system', language: 'system', city: 'oslo', showRestrictedVenues: false },
  audience: 'private',
  favorites: [],
});
const flush = async () => {
  for (let i = 0; i < 12; i++) await new Promise<void>((r) => setImmediate(r));
};
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
function fixture() {
  const locks = webLocks();
  const values = new Map<string, unknown>([
    ['plan', [item]],
    ['personalPlan', [item]],
    ['socialIdentity:https://gaute.beer', { personId: 'owner' }],
    [key, { version: 1, enabled: true, revision: 1, baseline: JSON.stringify(base()) }],
  ]);
  const io = {
    read: async <T>(name: string) => structuredClone(values.get(name) ?? null) as T | null,
    write: async (name: string, data: unknown) => {
      values.set(name, structuredClone(data));
    },
  };
  function mount() {
    const runtime = privateRealm(locks);
    const favorites = runtime.favorites({
      read: () => io.read('favoritePlaces'),
      write: (data) => io.write('favoritePlaces', data),
      lock: runtime.lock,
    });
    const store = mountStore({ runtime, read: io.read, write: io.write, favoriteStore: favorites });
    return { runtime, store, favorites };
  }
  return { locks, values, io, mount };
}

test('independent web realms serialize actual StoreProvider edits behind cloud apply and retain the edited original as a conflict after restart', async (t) => {
  const f = fixture();
  const a = f.mount(),
    b = f.mount();
  t.after(a.store.close);
  t.after(b.store.close);
  await flush();
  assert.notEqual(
    a.runtime.edits,
    b.runtime.edits,
    'The realms must not share the in-memory recovery helper',
  );
  const reached = deferred(),
    disk = deferred();
  const recovery = a.runtime.edits.privateLocalRecovery(
    key,
    a.runtime.versions.privateRecoveryVersions(key, { ...f.io, lock: a.runtime.lock }),
  );
  const applying = a.runtime.lock('private-local:https://gaute.beer', () =>
    recovery.apply(
      base(),
      async () => {
        await a.runtime.coordination.markPrivateLocalReplacement();
        reached.resolve();
        await disk.promise;
        await a.store.value.replacePrivatePlan([]);
      },
      async (data) => a.store.value.replacePrivatePlan(data.plan),
    ),
  );
  await reached.promise;
  b.store.value.toggle('original');
  await flush();
  assert.equal(
    (f.values.get('plan') as (typeof item)[])[0].done,
    false,
    'B waits for the real origin lock',
  );
  disk.resolve();
  await applying;
  await b.runtime.coordination.flushPrivateLocalEdits();
  await flush();
  assert.equal((f.values.get('plan') as (typeof item)[])[0].done, true);
  assert.equal((f.values.get(key) as { conflict: boolean }).conflict, true);
  const drafts = f.values.get(key + ':drafts') as { data: PrivateSyncState }[];
  assert.ok(
    drafts.some((row) => row.data.plan[0]?.done === true),
    'The successfully saved edited branch is independently recoverable',
  );
  a.store.render();
  await flush();
  assert.equal(
    (f.values.get('plan') as (typeof item)[])[0].done,
    true,
    'A stale render must never write its empty cloud plan back to storage',
  );
  const c = f.mount();
  t.after(c.store.close);
  await flush();
  assert.equal(c.store.value.plan[0].done, true);
  assert.ok(
    f.locks.requests.filter(
      (name) => name === 'gaute-identity-storage:private-local:https://gaute.beer',
    ).length >= 2,
  );
});

test('a previously saved edit in another realm is captured from disk rather than A’s stale render and cannot be replaced automatically', async (t) => {
  const f = fixture();
  const a = f.mount(),
    b = f.mount();
  t.after(a.store.close);
  t.after(b.store.close);
  await flush();
  b.store.value.toggle('original');
  await b.runtime.coordination.flushPrivateLocalEdits();
  await flush();
  assert.equal(a.store.value.plan[0].done, false);
  let applied = 0;
  const client = privateSyncClient({
    read: () => f.io.read(key),
    write: (data) => f.io.write(key, data),
    capture: async () => ({ ...base(), plan: await a.store.value.privatePlan() }),
    apply: async () => {
      applied++;
      await a.store.value.replacePrivatePlan([]);
    },
    preserve: async () => {},
    remote: async () => ({ revision: 2, data: { ...base(), plan: [] }, updatedAt: 2 }),
    upload: async () => assert.fail('No disclosure before conflict review'),
    lock: (work) => a.runtime.lock('private-local:https://gaute.beer', work),
    unique: () => 'unused',
  });
  await client.load();
  await client.sync();
  assert.equal(applied, 0);
  assert.equal(client.getSnapshot().conflict, true);
  assert.equal((f.values.get('plan') as (typeof item)[])[0].done, true);
});

test('settings and favourites in a second realm retain their observed branch through cloud replacement', async (t) => {
  const f = fixture();
  f.values.set('favoritePlaces', ['old']);
  const a = f.mount(),
    b = f.mount();
  t.after(a.store.close);
  t.after(b.store.close);
  await a.favorites.load();
  await b.favorites.load();
  await flush();
  const reached = deferred(),
    disk = deferred();
  const cloud = a.runtime.lock('private-local:https://gaute.beer', async () => {
    reached.resolve();
    await disk.promise;
    await a.runtime.coordination.markPrivateLocalReplacement();
    await f.io.write('city', 'lund');
    await a.favorites.replace([]);
  });
  await reached.promise;
  b.store.value.setCity('oslo');
  const favorite = b.store.value.toggleFavorite('new');
  disk.resolve();
  await cloud;
  await favorite;
  await b.runtime.coordination.flushPrivateLocalEdits();
  await flush();
  assert.equal(f.values.get('city'), 'oslo');
  assert.deepEqual(f.values.get('favoritePlaces'), ['new', 'old']);
  const drafts = f.values.get(key + ':drafts') as { data: PrivateSyncState }[];
  assert.ok(drafts.some((row) => row.data.settings.city === 'oslo'));
  assert.ok(
    drafts.some((row) => row.data.favorites?.includes('old') && row.data.favorites.includes('new')),
  );
  assert.equal((f.values.get(key) as { conflict: boolean }).conflict, true);
});

test('a queued edit from a stale realm cannot read or mutate the destination profile after a switch', async (t) => {
  const f = fixture();
  const a = f.mount(),
    b = f.mount();
  t.after(a.store.close);
  t.after(b.store.close);
  await flush();
  const reached = deferred(),
    disk = deferred();
  const switching = a.runtime.lock('private-local:https://gaute.beer', async () => {
    reached.resolve();
    await disk.promise;
    await f.io.write('plan', [{ ...item, id: 'destination-private' }]);
    await f.io.write('socialIdentity:https://gaute.beer', { personId: 'destination' });
  });
  await reached.promise;
  b.store.value.toggle('original');
  disk.resolve();
  await switching;
  await b.runtime.coordination.flushPrivateLocalEdits();
  await flush();
  assert.equal((f.values.get('plan') as (typeof item)[])[0].id, 'destination-private');
  assert.match(b.store.value.message, /Could not save Tonight/);
  assert.equal(f.values.has('privateSync:https://gaute.beer:destination:drafts'), false);
});

for (const persistent of [false, true])
  test(`immutable recovery survives finalization plus ${persistent ? 'persistent' : 'one-shot'} checkpoint failure and a completely fresh realm`, async (t) => {
    const f = fixture();
    const a = f.mount();
    t.after(a.store.close);
    await flush();
    const reached = deferred(),
      disk = deferred();
    let pause = true,
      failing = false;
    const io = {
      ...f.io,
      lock: a.runtime.lock,
      write: async (name: string, value: unknown) => {
        if (name === key + ':recoveryComplete' && pause) {
          pause = false;
          reached.resolve();
          await disk.promise;
        }
        if (name === key + ':recovery' && failing) {
          if (!persistent) failing = false;
          throw Error('Checkpoint disk failure');
        }
        await f.io.write(name, value);
      },
    };
    const recovery = a.runtime.edits.privateLocalRecovery(
      key,
      a.runtime.versions.privateRecoveryVersions(key, io),
    );
    const applying = recovery.apply(
      base(),
      async () => {
        await a.store.value.replacePrivatePlan([]);
      },
      async (data) => a.store.value.replacePrivatePlan(data.plan),
    );
    await reached.promise;
    a.store.value.toggle('original');
    failing = true;
    disk.resolve();
    if (persistent) await assert.rejects(applying, /Checkpoint disk failure/);
    else await assert.rejects(applying, /changed during synchronization/);
    // Abrupt process death: do not release/retry the old in-memory helper.
    const fresh = f.mount();
    t.after(fresh.store.close);
    await flush();
    const revived = fresh.runtime.edits.privateLocalRecovery(
      key,
      fresh.runtime.versions.privateRecoveryVersions(key, { ...f.io, lock: fresh.runtime.lock }),
    );
    if (persistent) {
      assert.deepEqual(f.values.get('plan'), []);
      assert.ok(f.values.get(key + ':recovery'), 'Finalization never deletes the durable original');
      assert.equal(
        await revived.recover(async (data) => fresh.store.value.replacePrivatePlan(data.plan)),
        true,
      );
    }
    await flush();
    assert.equal((f.values.get('plan') as (typeof item)[])[0]?.done, true);
    assert.equal(fresh.store.value.plan[0]?.done, true);
    const versions = await fresh.runtime.versions.readPrivateRecoveryVersions(key, f.io.read);
    assert.ok(versions.some((entry) => entry.data.plan[0]?.done === true));
  });

test('a private edit queued before joining a group updates the private plan without replacing the group snapshot', async (t) => {
  const f = fixture();
  const a = f.mount(),
    b = f.mount();
  t.after(a.store.close);
  t.after(b.store.close);
  await flush();
  const reached = deferred(),
    disk = deferred();
  const held = a.runtime.lock('private-local:https://gaute.beer', async () => {
    reached.resolve();
    await disk.promise;
  });
  await reached.promise;
  b.store.value.toggle('original');
  const group = { ...item, id: 'group-only' };
  b.store.shared.session = { snapshot: { revision: 1, items: [] } } as any;
  b.store.shared.changed?.([group]);
  await f.io.write('convexSession', { snapshot: { revision: 1, items: [] } });
  await f.io.write('plan', [group]);
  disk.resolve();
  await held;
  await b.runtime.coordination.flushPrivateLocalEdits();
  await flush();
  assert.equal(b.store.value.plan[0].id, 'group-only');
  assert.equal((f.values.get('plan') as (typeof item)[])[0].id, 'group-only');
  assert.equal((f.values.get('personalPlan') as (typeof item)[])[0].done, true);
});

test('two rapid local mutations keep FIFO semantics while independent stale branches are retained for review', async (t) => {
  const f = fixture();
  const a = f.mount(),
    b = f.mount();
  t.after(a.store.close);
  t.after(b.store.close);
  await flush();
  b.store.value.toggle('original');
  b.store.value.toggle('original');
  await b.runtime.coordination.flushPrivateLocalEdits();
  await flush();
  assert.equal((f.values.get('plan') as (typeof item)[])[0].done, false);
  a.store.value.countBeer('original', 1);
  await a.runtime.coordination.flushPrivateLocalEdits();
  await flush();
  b.store.value.toggle('original');
  await b.runtime.coordination.flushPrivateLocalEdits();
  await flush();
  const versions = f.values.get(key + ':drafts') as { data: PrivateSyncState }[];
  assert.ok(versions.some((row) => row.data.plan[0]?.beerCounts?.personal === 1));
  assert.ok(versions.some((row) => row.data.plan[0]?.done === true));
  assert.equal((f.values.get(key) as { conflict: boolean }).conflict, true);
});

test('restart preparation and group entry never overwrite another realm’s successfully saved private plan', async (t) => {
  const f = fixture();
  const a = f.mount(),
    b = f.mount();
  t.after(a.store.close);
  t.after(b.store.close);
  await flush();
  b.store.value.toggle('original');
  await b.runtime.coordination.flushPrivateLocalEdits();
  await flush();
  assert.equal(a.store.value.plan[0].done, false, 'A still displays its older render');
  await a.store.value.prepareForRestart();
  assert.equal((f.values.get('plan') as (typeof item)[])[0].done, true);
  await a.store.value.joinShared('proof-invite', 'Mine');
  assert.equal((f.values.get('personalPlan') as (typeof item)[])[0].done, true);
});
