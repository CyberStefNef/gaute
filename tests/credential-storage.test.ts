import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createCredentialStorage,
  GROUP_ACCESS_RECOVERY,
  isCredentialState,
} from '../src/lib/credential-storage';
import { SharedQueueSync } from '../src/lib/shared-queue';
import { SHARED_BASE_URL } from '../src/lib/shared-protocol';
function harness() {
  const raw = new Map<string, unknown>(),
    vault = new Map<string, string>();
  let next = 0,
    failVault = false,
    failRaw = false,
    failDelete = false,
    failRead = false;
  const storage = createCredentialStorage({
    readRaw: async (key) => structuredClone(raw.get(key) ?? null),
    writeRaw: async (key, value) => {
      if (failRaw) throw Error('disk full');
      raw.set(key, structuredClone(value));
    },
    readSecret: async (key) => {
      if (failRead) throw Error('vault locked');
      return vault.get(key) ?? null;
    },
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
    failRead: (value: boolean) => (failRead = value),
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
test('missing vault entries preserve snapshots and pending changes without blocking fresh access', async () => {
  const h = harness();
  await h.storage.write('convexSession', session);
  h.failDelete(true);
  await h.storage.write('convexSession', { ...session, memberToken: 'replacement' });
  assert.equal((await h.storage.read<typeof session>('convexSession'))?.memberToken, 'replacement');
  const row = structuredClone(h.raw.get('convexSession'));
  h.vault.clear();
  assert.equal(await h.storage.read('convexSession'), null);
  assert.deepEqual(h.raw.get('convexSession'), row);
  const recovery = h.raw.get(GROUP_ACCESS_RECOVERY) as { publicValue: typeof session }[];
  assert.deepEqual(recovery[0].publicValue.outbox, session.outbox);
  assert.deepEqual(recovery[0].publicValue.snapshot, session.snapshot);
  await h.storage.read('convexSession');
  assert.equal((h.raw.get(GROUP_ACCESS_RECOVERY) as unknown[]).length, 1);
});

test('locked Keychain errors and failed recovery writes preserve the original credentials', async () => {
  const h = harness();
  await h.storage.write('convexSession', session);
  const original = structuredClone(h.raw.get('convexSession'));
  h.failRead(true);
  await assert.rejects(h.storage.read('convexSession'), /vault locked/);
  assert.equal(h.raw.has(GROUP_ACCESS_RECOVERY), false);
  h.failRead(false);
  h.vault.clear();
  h.failRaw(true);
  await assert.rejects(h.storage.read('convexSession'), /disk full/);
  assert.deepEqual(h.raw.get('convexSession'), original);
});

test('a restored database with missing Keychain items can hydrate and join again', async () => {
  const h = harness();
  const token = 'a'.repeat(43),
    invite = 'https://gaute.beer/join#session=' + token;
  await h.storage.write('convexSession', { ...session, token });
  await h.storage.write('convexGroupIdentities', {
    ['https://gaute.beer#' + token]: { memberToken: 'old-member', memberName: 'Stef' },
  });
  h.raw.set('plan', [{ id: 'personal-edit' }]);
  h.vault.clear();
  const sync = new SharedQueueSync(() => {}, {
    readState: async <T>(key: string) =>
      isCredentialState(key) ? h.storage.read<T>(key) : ((h.raw.get(key) ?? null) as T | null),
    writeState: async (key, value) => {
      if (isCredentialState(key)) await h.storage.write(key, value);
      else h.raw.set(key, value);
    },
    request: async (method) => {
      if (method === 'prepareJoin') return { joinToken: 'join.prepared-secret' };
      const identities =
        await h.storage.read<Record<string, { memberToken: string; pendingJoin: boolean }>>(
          'convexGroupIdentities',
        );
      assert.equal(identities!['https://gaute.beer#' + token].memberToken, 'join.prepared-secret');
      assert.equal(identities!['https://gaute.beer#' + token].pendingJoin, true);
      assert.equal(JSON.stringify([...h.raw.values()]).includes('join.prepared-secret'), false);
      return {
        memberToken: 'join.prepared-secret',
        memberId: 'new-member-id',
        snapshot: { revision: 1, items: [] },
      };
    },
    subscribe: () => () => {},
    close() {},
  });
  await sync.hydrate();
  assert.equal(Boolean(sync.session), false);
  await sync.join(invite, 'Stef');
  assert.equal(sync.session?.memberToken, 'join.prepared-secret');
  assert.deepEqual(sync.session?.outbox, []);
  assert.deepEqual(h.raw.get('plan'), [{ id: 'personal-edit' }]);
  assert.ok((h.raw.get(GROUP_ACCESS_RECOVERY) as unknown[]).length >= 1);
});

test('one unavailable remembered group does not hide another valid membership', async () => {
  const h = harness();
  const groups = { first: { memberToken: 'one' }, second: { memberToken: 'two' } };
  await h.storage.write('convexGroupIdentities', groups);
  const saved = h.raw.get('convexGroupIdentities') as { rows: { ref: string }[] };
  h.vault.delete(saved.rows[0].ref);
  assert.deepEqual(await h.storage.read('convexGroupIdentities'), { second: groups.second });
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

test('a pending join token is never offered as proof of group membership', async () => {
  const stored: Record<string, unknown> = {
    convexGroupIdentities: {
      [SHARED_BASE_URL + '#join-group']: { memberToken: 'join.pending', pendingJoin: true },
      [SHARED_BASE_URL + '#own-group']: { memberToken: 'member-token' },
    },
  };
  const sync = new SharedQueueSync(() => {}, {
    readState: async <T>(key: string) => stored[key] as T,
    writeState: async (key: string, value: unknown) => {
      stored[key] = value;
    },
    persistSession: async () => {},
    request: async () => {
      throw Error('No request expected.');
    },
    subscribe: () => () => {},
    close() {},
  } as unknown as ConstructorParameters<typeof SharedQueueSync>[1]);
  assert.deepEqual(await sync.groupPrivacyProofs(), [
    { token: 'own-group', memberToken: 'member-token' },
  ]);
});

test('an admin removal ends the session, forgets its credential and reports it', async () => {
  const h = harness();
  const token = 'r'.repeat(43);
  await h.storage.write('convexSession', {
    ...session,
    token,
    baseUrl: SHARED_BASE_URL,
    installationId: 'device',
    memberToken: 'removed-member',
    outbox: [],
  });
  await h.storage.write('convexGroupIdentities', {
    ['https://gaute.beer#' + token]: { memberToken: 'removed-member', memberName: 'Ben' },
  });
  let fail: ((error: Error) => void) | undefined;
  const sync = new SharedQueueSync(() => {}, {
    readState: async <T>(key: string) =>
      isCredentialState(key) ? h.storage.read<T>(key) : ((h.raw.get(key) ?? null) as T | null),
    writeState: async (key, value) => {
      if (isCredentialState(key)) await h.storage.write(key, value);
      else h.raw.set(key, value);
    },
    request: async () => ({ revision: 1, items: [] }),
    subscribe: (_credentials, _changed, _connection, error) => {
      fail = error;
      return () => {};
    },
    close() {},
  } as ConstructorParameters<typeof SharedQueueSync>[1]);
  await sync.hydrate();
  sync.setActive(true);
  assert.equal(sync.session?.token, token);
  await new Promise((resolve) => setTimeout(resolve, 20));
  fail!(new Error('This group membership is unavailable.'));
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(sync.session, null);
  assert.equal(sync.removedFromGroup, true);
  assert.deepEqual(await sync.groupPrivacyProofs(), []);
});
