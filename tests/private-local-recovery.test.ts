import test from 'node:test';
import assert from 'node:assert/strict';
import {
  privateLocalRecovery,
  privateLocalEdit,
  privateLocalEditAsync,
  PrivateLocalEditConflict,
} from '../src/lib/private-local-edits';
import type { PrivateSyncState } from '../src/lib/private-sync-state';

const base = (): PrivateSyncState => ({
  version: 1,
  plan: [],
  favorites: [],
  settings: { appearance: 'system', language: 'system', city: 'oslo', showRestrictedVenues: false },
  audience: 'private',
});
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function fixture(key: string) {
  let data: PrivateSyncState | null = null;
  const io = {
    read: async () => structuredClone(data),
    write: async (next: PrivateSyncState | null) => {
      data = structuredClone(next);
    },
    complete: async () => {
      data = null;
    },
  };
  return { io, recovery: privateLocalRecovery(key, io), data: () => structuredClone(data) };
}

test('persistent journal failure blocks replacement and release until all retained edits can be checkpointed', async () => {
  const f = fixture('failed-journal');
  let failing = true;
  let replacements = 0;
  const write = f.io.write;
  f.io.write = async (data) => {
    if (failing) throw Error('Journal disk failure');
    await write(data);
  };
  // Recreate with the failing writer; controller IO is immutable per owner.
  const recovery = privateLocalRecovery('failed-journal', f.io);
  await assert.rejects(
    recovery.apply(
      base(),
      async () => {
        replacements++;
      },
      async () => {
        replacements++;
      },
    ),
    /Journal disk failure/,
  );
  privateLocalEdit(
    () => assert.fail('Pending edits cannot run on partial state'),
    (data) => ({ ...data, audience: 'friends' }),
  );
  await assert.rejects(recovery.release(), /Journal disk failure/);
  assert.equal(replacements, 0);
  failing = false;
  let restored: PrivateSyncState | undefined;
  await recovery.recover(async (data) => {
    assert.deepEqual(f.data(), data, 'Restoration always follows its durable checkpoint');
    restored = data;
  });
  assert.equal(restored?.audience, 'friends');
  assert.equal(f.data(), null);
});

test('an edit arriving during recovery-record removal cannot be cleared or acknowledged without restoration', async () => {
  const f = fixture('clear-race');
  const reached = deferred(),
    disk = deferred();
  const complete = f.io.complete;
  let pause = true;
  f.io.complete = async () => {
    if (pause) {
      pause = false;
      reached.resolve();
      await disk.promise;
    }
    await complete();
  };
  const recovery = privateLocalRecovery('clear-race', f.io);
  let restored: PrivateSyncState | undefined;
  const applying = recovery.apply(
    base(),
    async () => {},
    async (data) => {
      assert.deepEqual(f.data(), data);
      restored = data;
    },
  );
  await reached.promise;
  privateLocalEdit(
    () => assert.fail('Never replay against cloud state'),
    (data) => ({ ...data, audience: 'friends' }),
  );
  disk.resolve();
  await assert.rejects(applying, PrivateLocalEditConflict);
  assert.equal(restored?.audience, 'friends');
  assert.equal(f.data(), null);
});

test('edits made while capturing the original are projected in FIFO order and an async edit settles only after recovery', async () => {
  const f = fixture('capture-race');
  const reached = deferred(),
    disk = deferred();
  let settled = false,
    failRestore = true;
  const applying = f.recovery.apply(
    async () => {
      reached.resolve();
      await disk.promise;
      return base();
    },
    async () => assert.fail('A capture-time edit prevents cloud replacement'),
    async () => {
      if (failRestore) throw Error('Rollback disk failure');
    },
  );
  await reached.promise;
  privateLocalEdit(
    () => assert.fail('Use snapshot projection'),
    (data) => ({ ...data, audience: 'friends' }),
  );
  const edit = privateLocalEditAsync(
    async () => assert.fail('Use snapshot projection'),
    (data) => ({ ...data, audience: 'group' }),
  ).then(() => {
    settled = true;
  });
  privateLocalEdit(
    () => assert.fail('Use snapshot projection'),
    (data) => ({ ...data, favorites: [data.audience] }),
  );
  disk.resolve();
  await assert.rejects(applying, /Rollback disk failure/);
  assert.equal(settled, false);
  assert.equal(f.data()?.audience, 'group');
  assert.deepEqual(f.data()?.favorites, ['group']);
  failRestore = false;
  await f.recovery.recover(async (data) => {
    assert.equal(data.audience, 'group');
    assert.deepEqual(data.favorites, ['group']);
  });
  await edit;
  assert.equal(settled, true);
});

test('failed original capture drains actions against the untouched device in FIFO order', async () => {
  const f = fixture('capture-failed');
  const reached = deferred(),
    disk = deferred();
  let audience = 'private';
  const applying = f.recovery.apply(
    async () => {
      reached.resolve();
      await disk.promise;
      throw Error('Capture disk failure');
    },
    async () => assert.fail('No cloud write after failed capture'),
    async () => assert.fail('No restore needed before replacement'),
  );
  await reached.promise;
  privateLocalEdit(
    () => {
      audience = 'friends';
    },
    (data) => ({ ...data, audience: 'friends' }),
  );
  const edit = privateLocalEditAsync(
    async () => {
      audience = 'group';
    },
    (data) => ({ ...data, audience: 'group' }),
  );
  disk.resolve();
  await assert.rejects(applying, /Capture disk failure/);
  await edit;
  assert.equal(audience, 'group');
  assert.equal(f.data(), null);
});

test('a stale coordinator stop callback cannot release a newly adopted recovery session for the same owner', async () => {
  const f = fixture('same-owner');
  await assert.rejects(
    f.recovery.apply(
      base(),
      async () => {
        throw Error('Cloud failed');
      },
      async () => {
        throw Error('Rollback failed');
      },
    ),
    /Rollback failed/,
  );
  const newer = privateLocalRecovery('same-owner', f.io);
  await assert.rejects(
    newer.recover(async () => {
      throw Error('Still failed');
    }),
    /Still failed/,
  );
  await f.recovery.release();
  privateLocalEdit(
    () => assert.fail('Old release must not detach the new session'),
    (data) => ({ ...data, audience: 'friends' }),
  );
  await newer.recover(async (data) => {
    assert.equal(data.audience, 'friends');
  });
  assert.equal(f.data(), null);
});

test('restart primes the recovery edit barrier before its asynchronous record read completes', async () => {
  const f = fixture('read-race');
  await assert.rejects(
    f.recovery.apply(
      base(),
      async () => {
        throw Error('Cloud failed');
      },
      async () => {
        throw Error('Rollback failed');
      },
    ),
    /Rollback failed/,
  );
  await f.recovery.release();
  const reached = deferred(),
    disk = deferred();
  const next = privateLocalRecovery('read-race', {
    ...f.io,
    async read() {
      reached.resolve();
      await disk.promise;
      return f.io.read();
    },
  });
  const loading = next.prepare();
  await reached.promise;
  privateLocalEdit(
    () => assert.fail('Do not execute against the partial cloud install'),
    (data) => ({ ...data, audience: 'friends' }),
  );
  const favorite = privateLocalEditAsync(
    async () => assert.fail('Replay the serialized snapshot'),
    (data) => ({ ...data, favorites: [data.audience] }),
  );
  disk.resolve();
  await loading;
  await next.recover(async (data) => {
    assert.deepEqual(f.data(), data);
    assert.equal(data.audience, 'friends');
    assert.deepEqual(data.favorites, ['friends']);
  });
  await favorite;
});

test('failed recovery reads retain arriving intents and block release until their target can be read', async () => {
  const f = fixture('failed-read');
  await f.io.write(base());
  let unreadable = true;
  const next = privateLocalRecovery('failed-read', {
    ...f.io,
    async read() {
      if (unreadable) throw Error('Recovery read failed');
      return f.io.read();
    },
  });
  await assert.rejects(next.prepare(), /Recovery read failed/);
  privateLocalEdit(
    () => assert.fail('Do not lose an edit while recovery is unreadable'),
    (data) => ({ ...data, audience: 'friends' }),
  );
  await assert.rejects(next.release(), /Recovery read failed/);
  unreadable = false;
  await next.recover(async (data) => {
    assert.equal(data.audience, 'friends');
    assert.deepEqual(f.data(), data);
  });
  assert.equal(f.data(), null);
});
