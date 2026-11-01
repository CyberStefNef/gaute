import test from 'node:test';
import assert from 'node:assert/strict';
import { privateSyncDrains } from '../src/lib/private-sync-drains';
import {
  applyPrivateLocal,
  privateLocalEdit,
  privateLocalEditAsync,
  privateLocalLock,
} from '../src/lib/private-local-edits';
import { identityStorageLock } from '../src/lib/identity-storage-lock';

test('close and unregister retain an outstanding drain before a later identity restoration', async () => {
  const drains = privateSyncDrains();
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const calls: string[] = [];
  const unregister = drains.register(async () => {
    await pending;
    calls.push('A settled');
  });
  void drains.stop();
  void unregister();
  const restore = drains.stop().then(() => {
    calls.push('B restored');
  });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, []);
  release();
  await restore;
  assert.equal(calls.at(-1), 'B restored');
});

test('edits made during asynchronous cloud application execute afterwards and survive', async () => {
  let appearance = 'system',
    favorites = ['old'];
  let release!: () => void, reached!: () => void;
  const disk = new Promise<void>((resolve) => {
    release = resolve;
  });
  const saving = new Promise<void>((resolve) => {
    reached = resolve;
  });
  const apply = applyPrivateLocal(async () => {
    reached();
    await disk;
    appearance = 'dark';
    favorites = ['cloud'];
  });
  await saving;
  privateLocalEdit(() => {
    appearance = 'light';
  });
  const edit = privateLocalEditAsync(async () => {
    favorites = [...favorites, 'chosen'];
  });
  release();
  await Promise.all([apply, edit]);
  assert.equal(appearance, 'light');
  assert.deepEqual(favorites, ['cloud', 'chosen']);
});

test('queued user actions survive an interrupted cloud apply and the shared profile lock fences restoration', async () => {
  const key = privateLocalLock('https://test.invalid/path');
  let release!: () => void, reached!: () => void;
  const disk = new Promise<void>((resolve) => {
    release = resolve;
  });
  const saving = new Promise<void>((resolve) => {
    reached = resolve;
  });
  const order: string[] = [];
  const apply = identityStorageLock(key, () =>
    applyPrivateLocal(async () => {
      reached();
      await disk;
      order.push('A settled');
      throw Error('Retired');
    }),
  );
  await saving;
  privateLocalEdit(() => {
    order.push('A local edit');
  });
  const restore = identityStorageLock(privateLocalLock('https://test.invalid/other'), async () => {
    order.push('B restored');
  });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(order, []);
  release();
  await assert.rejects(apply, /Retired/);
  await restore;
  assert.deepEqual(order, ['A settled', 'A local edit', 'B restored']);
});

test('a failed queued action cannot discard later local edits', async () => {
  const applied: string[] = [];
  await assert.rejects(
    applyPrivateLocal(async () => {
      privateLocalEdit(() => {
        throw Error('Invalid action');
      });
      privateLocalEdit(() => {
        applied.push('retained');
      });
    }),
    /queued local edit needs review/,
  );
  assert.deepEqual(applied, ['retained']);
});

test('new edits arriving during an asynchronous drain retain their chronological order', async () => {
  let release!: () => void, reached!: () => void;
  const disk = new Promise<void>((resolve) => {
    release = resolve;
  });
  const saving = new Promise<void>((resolve) => {
    reached = resolve;
  });
  let appearance = 'dark';
  let favorite!: Promise<void>;
  const applying = applyPrivateLocal(async () => {
    favorite = privateLocalEditAsync(async () => {
      reached();
      await disk;
    });
    privateLocalEdit(() => {
      appearance = 'light';
    });
  });
  await saving;
  privateLocalEdit(() => {
    appearance = 'system';
  });
  release();
  await Promise.all([applying, favorite]);
  assert.equal(appearance, 'system');
});
