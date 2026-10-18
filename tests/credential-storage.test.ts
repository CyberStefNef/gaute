import test from 'node:test';
import assert from 'node:assert/strict';
import { createCredentialStorage } from '../src/lib/credential-storage';
function harness() {
  const raw = new Map<string, unknown>(),
    vault = new Map<string, string>();
  let next = 0,
    failVault = false,
    failRaw = false,
    failDelete = false;
  const storage = createCredentialStorage({
    readRaw: async (key) => structuredClone(raw.get(key) ?? null),
    writeRaw: async (key, value) => {
      if (failRaw) throw Error('disk full');
      raw.set(key, structuredClone(value));
    },
    readSecret: async (key) => vault.get(key) ?? null,
    writeSecret: async (key, value) => {
      if (failVault) throw Error('vault locked');
      vault.set(key, value);
    },
    deleteSecret: async (key) => {
      if (failDelete) throw Error('delete failed');
      vault.delete(key);
    },
    unique: () => String(++next),
  });
  return {
    raw,
    vault,
    storage,
    failVault: (value: boolean) => (failVault = value),
    failRaw: (value: boolean) => (failRaw = value),
    failDelete: (value: boolean) => (failDelete = value),
  };
}
const session = {
  token: 'invite-secret',
  memberToken: 'member-secret',
  adminToken: 'admin-secret',
  viewToken: 'viewer-secret',
  pushToken: 'push-secret',
  memberName: 'Gaute',
  snapshot: {
    items: Array.from({ length: 300 }, (_, i) => ({ id: String(i), venue: 'Bar '.repeat(50) })),
  },
  outbox: [{ type: 'drink', itemId: 'one', delta: 1 }],
};

test('migration removes credential values and map keys from SQLite and retains large plans/outbox', async () => {
  const h = harness();
  h.raw.set('sharedSession', session);
  assert.deepEqual(await h.storage.read('sharedSession'), session);
  const stored = JSON.stringify(h.raw.get('sharedSession'));
  for (const secret of [
    'invite-secret',
    'member-secret',
    'admin-secret',
    'viewer-secret',
    'push-secret',
  ])
    assert.ok(!stored.includes(secret));
  assert.ok([...h.vault.values()].every((value) => Buffer.byteLength(value) < 2048));
  assert.deepEqual(await h.storage.read('sharedSession'), session);
  const groups = {
    'https://gaute.beer#invite-secret': {
      memberToken: 'member-secret',
      adminToken: 'admin-secret',
      memberName: 'Gaute',
      label: 'Friday',
    },
    'https://gaute.beer#second-secret': { memberToken: 'other-member', label: 'Saturday' },
  };
  h.raw.set('sharedGroupIdentities', groups);
  assert.deepEqual(await h.storage.read('sharedGroupIdentities'), groups);
  assert.ok(!JSON.stringify(h.raw.get('sharedGroupIdentities')).includes('secret'));
  assert.deepEqual(await h.storage.read('sharedGroupIdentities'), groups);
});
test('failed vault migration preserves legacy data and can retry', async () => {
  const h = harness();
  h.raw.set('sharedSession', session);
  h.failVault(true);
  await assert.rejects(h.storage.read('sharedSession'), /vault locked/);
  assert.deepEqual(h.raw.get('sharedSession'), session);
  assert.equal(h.vault.size, 0);
  h.failVault(false);
  assert.deepEqual(await h.storage.read('sharedSession'), session);
});
test('SQLite commit failure keeps the previous vault generation readable', async () => {
  const h = harness();
  await h.storage.write('sharedSession', session);
  const previous = structuredClone(h.raw.get('sharedSession')),
    size = h.vault.size;
  h.failRaw(true);
  await assert.rejects(
    h.storage.write('sharedSession', { ...session, memberToken: 'replacement' }),
    /disk full/,
  );
  assert.deepEqual(h.raw.get('sharedSession'), previous);
  assert.equal(h.vault.size, size);
  assert.deepEqual(await h.storage.read('sharedSession'), session);
});
test('serialized concurrent writes keep the last state and clean superseded credentials', async () => {
  const h = harness();
  await Promise.all([
    h.storage.write('sharedSession', session),
    h.storage.write('sharedSession', { ...session, memberToken: 'replacement' }),
  ]);
  assert.equal((await h.storage.read<typeof session>('sharedSession'))?.memberToken, 'replacement');
  assert.equal(h.vault.size, 1);
  await h.storage.write('sharedSession', null);
  assert.equal(h.vault.size, 0);
  assert.equal(await h.storage.read('sharedSession'), null);
});
test('missing vault entries fail without overwriting stored references, and cleanup failure does not fail a commit', async () => {
  const h = harness();
  await h.storage.write('sharedSession', session);
  h.failDelete(true);
  await h.storage.write('sharedSession', { ...session, memberToken: 'replacement' });
  assert.equal((await h.storage.read<typeof session>('sharedSession'))?.memberToken, 'replacement');
  const row = structuredClone(h.raw.get('sharedSession'));
  h.vault.clear();
  await assert.rejects(h.storage.read('sharedSession'), /credentials are unavailable/);
  assert.deepEqual(h.raw.get('sharedSession'), row);
});

test('queue-only changes reuse the existing credential reference', async () => {
  const h = harness();
  await h.storage.write('sharedSession', session);
  const previous = structuredClone(h.raw.get('sharedSession')) as { rows: { ref: string }[] };
  await h.storage.write('sharedSession', { ...session, outbox: [] });
  const next = h.raw.get('sharedSession') as { rows: { ref: string }[] };
  assert.equal(next.rows[0].ref, previous.rows[0].ref);
  assert.equal(h.vault.size, 1);
  assert.deepEqual((await h.storage.read<typeof session>('sharedSession'))?.outbox, []);
});

test('a partial remembered-groups migration rolls back all new vault entries', async () => {
  const groups = {
    'https://gaute.beer#first': { memberToken: 'one' },
    'https://gaute.beer#second': { memberToken: 'two' },
  };
  let raw: unknown = groups,
    writes = 0;
  const vault = new Map<string, string>();
  const storage = createCredentialStorage({
    readRaw: async () => raw,
    writeRaw: async (_key, value) => {
      raw = value;
    },
    readSecret: async (key) => vault.get(key) ?? null,
    writeSecret: async (key, value) => {
      if (++writes === 2) throw Error('vault full');
      vault.set(key, value);
    },
    deleteSecret: async (key) => {
      vault.delete(key);
    },
    unique: () => String(writes),
  });
  await assert.rejects(storage.read('sharedGroupIdentities'), /vault full/);
  assert.equal(raw, groups);
  assert.equal(vault.size, 0);
  assert.deepEqual(await storage.read('sharedGroupIdentities'), groups);
});
