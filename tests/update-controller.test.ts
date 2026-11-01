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

test('a check without an update never downloads; a failed fetch cannot claim the running app is current', async () => {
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
  assert.equal(await vanished(), 'unavailable');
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

test('a background downloaded update is ready to restart even when no server update is reported', async () => {
  let checked = 0;
  const check = createUpdateChecker(
    {
      checkForUpdateAsync: async () => {
        checked++;
        return { isAvailable: false, isRollBackToEmbedded: false };
      },
      fetchUpdateAsync: async () => {
        throw Error('Already downloaded');
      },
    },
    undefined,
    () => ({ isUpdatePending: true }),
  );
  assert.equal(await check(), 'ready');
  assert.equal(checked, 0);
});

test('background downloads do not produce a false current result or start another download', async () => {
  const check = createUpdateChecker(
    {
      checkForUpdateAsync: async () => {
        throw Error('Background download already running');
      },
      fetchUpdateAsync: async () => {
        throw Error('Do not duplicate download');
      },
    },
    undefined,
    () => ({ isDownloading: true }),
  );
  assert.equal(await check(), 'downloading');
});

test('a pending download that finishes during a server check is reported ready', async () => {
  let pending = false;
  const check = createUpdateChecker(
    {
      checkForUpdateAsync: async () => {
        pending = true;
        return { isAvailable: false, isRollBackToEmbedded: false };
      },
      fetchUpdateAsync: async () => {
        throw Error('Already downloaded');
      },
    },
    undefined,
    () => ({ isUpdatePending: pending }),
  );
  assert.equal(await check(), 'ready');
});

test('Expo failed-launch and rejected rollback reasons are not reported as current', async () => {
  for (const reason of [
    'updatePreviouslyFailed',
    'rollbackNoEmbeddedConfiguration',
    'rollbackRejectedBySelectionPolicy',
  ]) {
    const check = createUpdateChecker({
      checkForUpdateAsync: async () => ({
        isAvailable: false,
        isRollBackToEmbedded: false,
        reason,
      }),
      fetchUpdateAsync: async () => {
        throw Error('No launchable update');
      },
    });
    assert.equal(await check(), reason === 'updatePreviouslyFailed' ? 'failed' : 'unavailable');
  }
});

test('emergency fallback cannot claim the running update is current, but a new download remains usable', async () => {
  let available = false;
  const check = createUpdateChecker(
    {
      checkForUpdateAsync: async () => ({ isAvailable: available, isRollBackToEmbedded: false }),
      fetchUpdateAsync: async () => ({ isNew: true, isRollBackToEmbedded: false }),
    },
    undefined,
    () => ({ isEmergencyLaunch: true }),
  );
  assert.equal(await check(), 'failed');
  available = true;
  assert.equal(await check(), 'ready');
});

test('normal selection policy rejection may mean the served update is already running', async () => {
  const check = createUpdateChecker({
    checkForUpdateAsync: async () => ({
      isAvailable: false,
      isRollBackToEmbedded: false,
      reason: 'updateRejectedBySelectionPolicy',
    }),
    fetchUpdateAsync: async () => {
      throw Error('No new update');
    },
  });
  assert.equal(await check(), 'current');
});

test('a recreated update checker recognizes the installed pending download without fetching again', async () => {
  let downloads = 0;
  let pending = false;
  const client = {
    checkForUpdateAsync: async () => ({ isAvailable: true, isRollBackToEmbedded: false }),
    fetchUpdateAsync: async () => {
      downloads++;
      pending = true;
      return { isNew: true, isRollBackToEmbedded: false };
    },
  };
  assert.equal(
    await createUpdateChecker(client, undefined, () => ({ isUpdatePending: pending }))(),
    'ready',
  );
  assert.equal(
    await createUpdateChecker(client, undefined, () => ({ isUpdatePending: pending }))(),
    'ready',
  );
  assert.equal(downloads, 1);
});

test('restart failure leaves saved state available and retry saves again before reloading successfully', async () => {
  const disk = { plan: '' };
  let attempts = 0;
  const sequence: string[] = [];
  const save = async () => {
    disk.plan = 'current';
    sequence.push('save');
  };
  const reload = async () => {
    sequence.push('reload');
    if (++attempts === 1) throw Error('Injected native reload failure');
  };
  await assert.rejects(restartAfterSaving(save, reload), /reload failure/);
  assert.equal(disk.plan, 'current');
  await restartAfterSaving(save, reload);
  assert.deepEqual(sequence, ['save', 'reload', 'save', 'reload']);
});
