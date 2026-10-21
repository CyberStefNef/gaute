import test from 'node:test';
import assert from 'node:assert/strict';
import { createUpdateChecker, restartAfterSaving } from '../src/lib/update-controller';

test('a rollback is downloaded even though Expo reports no new update', async () => {
  let fetched = 0;
  const check = createUpdateChecker({
    checkForUpdateAsync: async () => ({ isAvailable: false, isRollBackToEmbedded: true }),
    fetchUpdateAsync: async () => {
      fetched++;
      return { isNew: false, isRollBackToEmbedded: true };
    },
  });
  assert.equal(await check(), 'rollback');
  assert.equal(fetched, 1);
});

test('Settings and foreground checks share a download; failures can be retried', async () => {
  let checks = 0;
  let downloads = 0;
  let fail = true;
  const check = createUpdateChecker({
    checkForUpdateAsync: async () => {
      checks++;
      return { isAvailable: true, isRollBackToEmbedded: false };
    },
    fetchUpdateAsync: async () => {
      downloads++;
      if (fail) throw Error('Offline');
      return { isNew: true, isRollBackToEmbedded: false };
    },
  });
  const first = check();
  assert.equal(check(), first);
  await assert.rejects(first, /Offline/);
  fail = false;
  assert.equal(await check(), 'ready');
  assert.equal(checks, 2);
  assert.equal(downloads, 2);
});

test('a check without an update never downloads; a vanished update is not marked ready', async () => {
  const check = createUpdateChecker({
    checkForUpdateAsync: async () => ({ isAvailable: false, isRollBackToEmbedded: false }),
    fetchUpdateAsync: async () => {
      throw Error('Should not fetch');
    },
  });
  assert.equal(await check(), 'current');
  const vanished = createUpdateChecker({
    checkForUpdateAsync: async () => ({ isAvailable: true, isRollBackToEmbedded: false }),
    fetchUpdateAsync: async () => ({ isNew: false, isRollBackToEmbedded: false }),
  });
  assert.equal(await vanished(), 'current');
});

test('restarting waits for pending writes and never reloads after a failed save', async () => {
  const operations: string[] = [];
  await restartAfterSaving(
    async () => {
      operations.push('saved');
    },
    async () => {
      operations.push('reloaded');
    },
  );
  assert.deepEqual(operations, ['saved', 'reloaded']);
  await assert.rejects(
    restartAfterSaving(
      async () => {
        throw Error('Disk full');
      },
      async () => {
        operations.push('lost writes');
      },
    ),
    /Disk full/,
  );
  assert.deepEqual(operations, ['saved', 'reloaded']);
});

test('an incompatible Android app gets a native upgrade instead of a misleading current result', async () => {
  const check = createUpdateChecker(
    {
      checkForUpdateAsync: async () => {
        throw Error('A native upgrade must not be treated as an OTA update');
      },
      fetchUpdateAsync: async () => {
        throw Error('Should not fetch');
      },
    },
    async () => true,
  );
  assert.equal(await check(), 'native');
});

test('failed native checks allow a compatible OTA but cannot claim the whole app is current', async () => {
  let available = true;
  let downloaded = true;
  const check = createUpdateChecker(
    {
      checkForUpdateAsync: async () => ({ isAvailable: available, isRollBackToEmbedded: false }),
      fetchUpdateAsync: async () => ({ isNew: downloaded, isRollBackToEmbedded: false }),
    },
    async () => {
      throw Error('Native release unavailable');
    },
  );
  assert.equal(await check(), 'ready');
  downloaded = false;
  await assert.rejects(check(), /Native release unavailable/);
  available = false;
  await assert.rejects(check(), /Native release unavailable/);
});
