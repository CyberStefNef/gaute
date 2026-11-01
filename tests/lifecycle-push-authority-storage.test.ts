import test from 'node:test';
import assert from 'node:assert/strict';
import { createCredentialStorage } from '../src/lib/credential-storage';
import { SHARED_BASE_URL, type SharedSession } from '../src/lib/shared-protocol';

// Exercise the actual credential envelope with independent raw-database and
// OS-vault stores, including a new adapter instance with no in-memory cache.
test('uncertain push registration authority stays in the vault across restart and is erased with group credentials', async () => {
  const raw = new Map<string, unknown>(),
    vault = new Map<string, string>();
  let generation = 0;
  const dependencies = {
    readRaw: async (key: string) => structuredClone(raw.get(key) ?? null),
    writeRaw: async (key: string, value: unknown) => {
      raw.set(key, structuredClone(value));
    },
    readSecret: async (key: string) => vault.get(key) ?? null,
    writeSecret: async (key: string, value: string) => {
      vault.set(key, value);
    },
    deleteSecret: async (key: string) => {
      vault.delete(key);
    },
    unique: () => String(++generation),
  };
  const pushTokens = ['ExpoPushToken[vault-authority-one]', 'ExpoPushToken[vault-authority-two]'];
  const session: SharedSession = {
    token: 'invite-secret',
    memberToken: 'member-secret',
    baseUrl: SHARED_BASE_URL,
    installationId: 'device',
    memberName: 'Host',
    snapshot: { revision: 1, items: [] },
    outbox: [],
    pushTokens,
  };
  const key = `${SHARED_BASE_URL}#${session.token}`;
  const identities = {
    [key]: { memberToken: session.memberToken, memberName: 'Host', pushTokens },
  };
  const storage = createCredentialStorage(dependencies);
  await storage.write('convexSession', session);
  await storage.write('convexGroupIdentities', identities);
  const encodedRaw = JSON.stringify([...raw.values()]);
  for (const secret of [...pushTokens, session.token, session.memberToken!])
    assert.equal(encodedRaw.includes(secret), false, `raw database must not contain ${secret}`);
  assert.ok(
    [...vault.values()].some((encoded) => pushTokens.every((token) => encoded.includes(token))),
  );
  const restored = createCredentialStorage(dependencies);
  assert.deepEqual(await restored.read('convexSession'), session);
  assert.deepEqual(await restored.read('convexGroupIdentities'), identities);
  assert.equal(
    (await restored.read<SharedSession>('convexSession'))!.pushToken,
    undefined,
    'uncertain revocation authority must not become confirmed opt-in',
  );
  await restored.write('convexSession', null);
  await restored.write('convexGroupIdentities', {});
  assert.equal(
    vault.size,
    0,
    'deleting both identity records removes all corresponding token authority',
  );
  assert.equal(await createCredentialStorage(dependencies).read('convexSession'), null);
  assert.deepEqual(await createCredentialStorage(dependencies).read('convexGroupIdentities'), {});
});
