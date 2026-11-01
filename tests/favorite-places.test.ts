import test from 'node:test';
import assert from 'node:assert/strict';
import { favoritePlaces, favoritePlacesStore } from '../src/lib/favorite-places';
import { archiveIdentity, readIdentityArchive } from '../src/lib/identity-local-state';

test('private favourite places serialize offline changes and verify durable storage before display', async () => {
  let saved: unknown = null,
    corrupt = false;
  const io = {
    read: async () => saved,
    write: async (value: string[]) => {
      saved = corrupt ? [] : structuredClone(value);
    },
  };
  const store = favoritePlacesStore(io);
  await store.load();
  await Promise.all([store.toggle('one'), store.toggle('two')]);
  assert.deepEqual(store.getSnapshot().places, ['one', 'two']);
  const restarted = favoritePlacesStore(io);
  await restarted.load();
  assert.deepEqual(restarted.getSnapshot().places, ['one', 'two']);
  corrupt = true;
  await assert.rejects(store.toggle('three'), /verified/);
  assert.deepEqual(store.getSnapshot().places, ['one', 'two']);
  assert.ok(store.getSnapshot().error);
});
test('profile archives preserve distinct favourite sets; invalid saved data cannot be silently replaced', async () => {
  const values = new Map<string, unknown>([['favoritePlaces', ['one']]]);
  const io = {
    readState: async <T>(key: string) => structuredClone(values.get(key) ?? null) as T | null,
    writeState: async (key: string, value: unknown) => {
      values.set(key, structuredClone(value));
    },
  };
  await archiveIdentity('https://gaute.beer', 'a', [], io);
  values.set('favoritePlaces', ['two']);
  await archiveIdentity('https://gaute.beer', 'b', [], io);
  assert.deepEqual((await readIdentityArchive('https://gaute.beer', 'a', io)).favorites, ['one']);
  assert.deepEqual((await readIdentityArchive('https://gaute.beer', 'b', io)).favorites, ['two']);
  assert.throws(() => favoritePlaces({ token: 'invalid' }), /recovery/);
  const invalid = favoritePlacesStore({
    read: async () => ['valid', 123],
    write: async () => {
      throw Error('Must not overwrite');
    },
  });
  await assert.rejects(invalid.load(), /recovery/);
  await assert.rejects(invalid.replace([]), /recovery/);
});

test('separate loaded stores serialize and reread the same durable favourites before toggling', async () => {
  let saved: unknown = ['old'];
  const io = {
    read: async () => structuredClone(saved),
    write: async (next: string[]) => {
      await new Promise((resolve) => setImmediate(resolve));
      saved = structuredClone(next);
    },
  };
  const first = favoritePlacesStore(io),
    second = favoritePlacesStore(io);
  const unsubscribe = first.subscribe(() => {});
  await Promise.all([first.load(), second.load()]);
  await Promise.all([first.toggle('one'), second.toggle('two')]);
  await Promise.all([first.refresh(), second.refresh()]);
  assert.deepEqual(saved, ['old', 'one', 'two']);
  assert.deepEqual(first.getSnapshot().places, ['old', 'one', 'two']);
  await Promise.all([first.toggle('same'), second.toggle('same')]);
  assert.deepEqual(saved, ['old', 'one', 'two']);
  // Another tab writes to storage; its storage/focus event requests refresh.
  saved = ['external'];
  await first.refresh();
  assert.deepEqual(first.getSnapshot().places, ['external']);
  await second.toggle('new');
  assert.deepEqual(saved, ['external', 'new']);
  unsubscribe();
});
