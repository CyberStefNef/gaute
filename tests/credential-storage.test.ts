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

test('SQLite commit failure keeps the previous vault generation readable', async () => {
  const h = harness();
  await h.storage.write('convexSession', session);
  const previous = structuredClone(h.raw.get('convexSession')),
    size = h.vault.size;
  h.failRaw(true);
  await assert.rejects(
    h.storage.write('convexSession', { ...session, memberToken: 'replacement' }),
    /disk full/,
  );
  assert.deepEqual(h.raw.get('convexSession'), previous);
  assert.equal(h.vault.size, size);
  assert.deepEqual(await h.storage.read('convexSession'), session);
});
test('serialized concurrent writes keep the last state and clean superseded credentials', async () => {
  const h = harness();
  await Promise.all([
    h.storage.write('convexSession', session),
    h.storage.write('convexSession', { ...session, memberToken: 'replacement' }),
  ]);
  assert.equal((await h.storage.read<typeof session>('convexSession'))?.memberToken, 'replacement');
  assert.equal(h.vault.size, 1);
  await h.storage.write('convexSession', null);
  assert.equal(h.vault.size, 0);
  assert.equal(await h.storage.read('convexSession'), null);
});
test('missing vault entries fail without overwriting stored references, and cleanup failure does not fail a commit', async () => {
  const h = harness();
  await h.storage.write('convexSession', session);
  h.failDelete(true);
  await h.storage.write('convexSession', { ...session, memberToken: 'replacement' });
  assert.equal((await h.storage.read<typeof session>('convexSession'))?.memberToken, 'replacement');
  const row = structuredClone(h.raw.get('convexSession'));
  h.vault.clear();
  await assert.rejects(h.storage.read('convexSession'), /credentials are unavailable/);
  assert.deepEqual(h.raw.get('convexSession'), row);
});

test('queue-only changes reuse the existing credential reference', async () => {
  const h = harness();
  await h.storage.write('convexSession', session);
  const previous = structuredClone(h.raw.get('convexSession')) as { rows: { ref: string }[] };
  await h.storage.write('convexSession', { ...session, outbox: [] });
  const next = h.raw.get('convexSession') as { rows: { ref: string }[] };
  assert.equal(next.rows[0].ref, previous.rows[0].ref);
  assert.equal(h.vault.size, 1);
  assert.deepEqual((await h.storage.read<typeof session>('convexSession'))?.outbox, []);
});

test('credentials are stored in the vault while large snapshots and outbox stay in SQLite', async () => {
  const h = harness();
  await h.storage.write('convexSession', session);
  assert.deepEqual(await h.storage.read('convexSession'), session);
  const raw = JSON.stringify(h.raw.get('convexSession'));
  assert.ok(!raw.includes('invite-secret'));
  assert.ok(!raw.includes('member-secret'));
  assert.ok(raw.includes('outbox'));
  assert.ok([...h.vault.values()].every((value) => Buffer.byteLength(value) < 2048));
});
