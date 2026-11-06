import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createGuestSessionCoordinator } from '../src/lib/social-session';
import { SocialCredentialStorageError, verifiedAuthStorage } from '../src/lib/social-auth-storage';

function fixture() {
  let checkpoint: unknown = null;
  let cookie = false;
  let userId = 'guest-1';
  let creations = 0;
  let ownerCalls = 0;
  const deps = {
    readCheckpoint: async () => checkpoint,
    writeCheckpoint: async (value: unknown) => {
      checkpoint = value;
    },
    hasCredential: () => cookie,
    assertCredentialStorage: () => {},
    getSession: async (): Promise<{ userId: string } | null> => ({ userId }),
    createAnonymousSession: async () => {
      creations++;
      cookie = true;
    },
    ensureOwner: async () => {
      ownerCalls++;
      return 'person-1';
    },
  };
  return {
    deps,
    stats: () => ({ creations, ownerCalls, checkpoint }),
    loseCredential: () => {
      cookie = false;
    },
    changeUser: () => {
      userId = 'guest-2';
    },
  };
}

test('guest initialization coalesces callers and restores the same owner after client recreation', async () => {
  const f = fixture();
  const client = createGuestSessionCoordinator(f.deps);
  const results = await Promise.all([client.connect(), client.connect(), client.connect()]);
  assert.deepEqual(results[0], { status: 'active', userId: 'guest-1', personId: 'person-1' });
  assert.deepEqual(results[1], results[0]);
  assert.equal(f.stats().creations, 1);
  assert.equal(f.stats().ownerCalls, 1);
  assert.deepEqual(await createGuestSessionCoordinator(f.deps).connect(), results[0]);
  assert.equal(f.stats().creations, 1);
});

test('credential loss and expiry do not replace an owner or overwrite the checkpoint', async () => {
  for (const mode of ['lost', 'expired'] as const) {
    const f = fixture();
    await createGuestSessionCoordinator(f.deps).connect();
    const saved = structuredClone(f.stats().checkpoint);
    if (mode === 'lost') f.loseCredential();
    else f.deps.getSession = async () => null;
    assert.deepEqual(await createGuestSessionCoordinator(f.deps).connect(), {
      status: 'recovery-required',
      reason: mode === 'lost' ? 'credentials-lost' : 'session-ended',
    });
    assert.equal(f.stats().creations, 1);
    assert.equal(f.stats().ownerCalls, 1);
    assert.deepEqual(f.stats().checkpoint, saved);
  }
});

test('a changed authenticated user or domain mapping cannot silently switch the local owner', async () => {
  for (const mode of ['user', 'person'] as const) {
    const f = fixture();
    await createGuestSessionCoordinator(f.deps).connect();
    const saved = structuredClone(f.stats().checkpoint);
    if (mode === 'user') f.changeUser();
    else f.deps.ensureOwner = async () => 'different-person';
    assert.deepEqual(await createGuestSessionCoordinator(f.deps).connect(), {
      status: 'recovery-required',
      reason: 'identity-changed',
    });
    assert.deepEqual(f.stats().checkpoint, saved);
    if (mode === 'user') assert.equal(f.stats().ownerCalls, 1);
  }
});

test('an offline first launch retries guest creation on the next connection', async () => {
  const f = fixture();
  const create = f.deps.createAnonymousSession;
  let attempts = 0;
  f.deps.createAnonymousSession = async () => {
    if (++attempts === 1) throw Error('Connection lost before credentials were stored');
    await create();
  };
  assert.deepEqual(await createGuestSessionCoordinator(f.deps).connect(), {
    status: 'unavailable',
    reason: 'connection',
  });
  assert.equal(f.stats().ownerCalls, 0);
  const second = await createGuestSessionCoordinator(f.deps).connect();
  assert.equal(second.status, 'active');
  assert.equal(attempts, 2);
  assert.equal(f.stats().ownerCalls, 1);
});

test('a persisted cookie recovers an interrupted initialization without another create', async () => {
  const f = fixture();
  const create = f.deps.createAnonymousSession;
  f.deps.createAnonymousSession = async () => {
    await create();
    throw Error('Response unavailable after credentials were saved');
  };
  await createGuestSessionCoordinator(f.deps).connect();
  assert.equal((await createGuestSessionCoordinator(f.deps).connect()).status, 'active');
  assert.equal(f.stats().creations, 1);
});

test('offline restore keeps the checkpoint and allows retry with the original credential', async () => {
  const f = fixture();
  const connected = await createGuestSessionCoordinator(f.deps).connect();
  const getSession = f.deps.getSession;
  const saved = structuredClone(f.stats().checkpoint);
  f.deps.getSession = async () => {
    throw Error('Offline');
  };
  assert.deepEqual(await createGuestSessionCoordinator(f.deps).connect(), {
    status: 'unavailable',
    reason: 'connection',
  });
  assert.deepEqual(f.stats().checkpoint, saved);
  f.deps.getSession = getSession;
  assert.deepEqual(await createGuestSessionCoordinator(f.deps).connect(), connected);
  assert.equal(f.stats().creations, 1);
});

test('unreadable or corrupt checkpoints fail before creating a session', async () => {
  for (const mode of ['invalid', 'unreadable', 'unsavable'] as const) {
    const f = fixture();
    if (mode === 'invalid') f.deps.readCheckpoint = async () => ({ version: 2 });
    if (mode === 'unreadable')
      f.deps.readCheckpoint = async () => {
        throw Error('SQLite unavailable');
      };
    if (mode === 'unsavable')
      f.deps.writeCheckpoint = async () => {
        throw Error('SQLite unavailable');
      };
    assert.deepEqual(await createGuestSessionCoordinator(f.deps).connect(), {
      status: 'unavailable',
      reason: 'storage',
    });
    assert.equal(f.stats().creations, 0);
  }
});

test('swallowed vault errors cannot establish ownership or acknowledge a durable session', async () => {
  const f = fixture();
  let failed = false;
  f.deps.createAnonymousSession = async () => {
    failed = true; // The upstream client swallowed a SecureStore rejection.
  };
  f.deps.assertCredentialStorage = () => {
    if (failed) throw new SocialCredentialStorageError();
  };
  assert.deepEqual(await createGuestSessionCoordinator(f.deps).connect(), {
    status: 'unavailable',
    reason: 'storage',
  });
  assert.equal(f.stats().ownerCalls, 0);
});

test('vault adapter verifies writes, latches thrown and silent failures, and redacts errors', async () => {
  for (const mode of ['ok', 'throws', 'silent'] as const) {
    const values = new Map<string, string>();
    const write = (key: string, value: string) => {
      if (mode === 'throws') throw Error(value);
      if (mode === 'ok') values.set(key, value);
    };
    const storage = verifiedAuthStorage({
      getItem: (key) => values.get(key) ?? null,
      setItem: write,
      getItemAsync: async (key) => values.get(key) ?? null,
      setItemAsync: async (key, value) => write(key, value),
    });
    const asyncStorage = verifiedAuthStorage({
      getItem: (key) => values.get(key) ?? null,
      setItem: write,
      getItemAsync: async (key) => values.get(key) ?? null,
      setItemAsync: async (key, value) => write(key, value),
    });
    if (mode === 'ok') {
      await asyncStorage.setItemAsync('async-cookie', 'private-async');
      assert.equal(await asyncStorage.getItemAsync('async-cookie'), 'private-async');
      asyncStorage.assertHealthy();
    } else {
      await assert.rejects(
        asyncStorage.setItemAsync('async-cookie', 'private-async'),
        (error: unknown) => {
          assert.ok(error instanceof SocialCredentialStorageError);
          assert.ok(!String(error).includes('private-async'));
          return true;
        },
      );
      assert.throws(asyncStorage.assertHealthy, SocialCredentialStorageError);
    }
    if (mode === 'ok') {
      storage.setItem('cookie', 'private-credential');
      assert.equal(storage.getItem('cookie'), 'private-credential');
      storage.assertHealthy();
    } else {
      assert.throws(
        () => storage.setItem('cookie', 'private-credential'),
        (error: unknown) => {
          assert.ok(error instanceof SocialCredentialStorageError);
          assert.ok(!String(error).includes('private-credential'));
          return true;
        },
      );
      assert.throws(storage.assertHealthy, SocialCredentialStorageError);
    }
  }
});

test('silent checkpoint loss stops guest creation before a non-idempotent sign-in request', async () => {
  const f = fixture();
  f.deps.writeCheckpoint = async () => {};
  assert.deepEqual(await createGuestSessionCoordinator(f.deps).connect(), {
    status: 'unavailable',
    reason: 'storage',
  });
  assert.equal(f.stats().creations, 0);
  assert.equal(f.stats().ownerCalls, 0);
});
