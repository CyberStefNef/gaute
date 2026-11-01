import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const execute = promisify(execFile);
// Called only by the pinned isolated harness. No remote-target command exists.
export async function provePrivacyRestore({
  browser,
  reference,
  admin,
  cli,
  envFile,
  working,
  root,
  origin,
  instance,
}) {
  assert.ok(['127.0.0.1', 'localhost', '172.17.0.1'].includes(new URL(origin).hostname));
  async function guest(name) {
    const device = browser();
    await device.request('/sign-in/anonymous', {});
    const client = await device.client(),
      id = await client.mutation(reference('people:ensure'), {});
    await client.mutation(reference('people:setName'), { displayName: name });
    return { device, client, id };
  }
  const source = await guest('Restore source'),
    target = await guest('Restore target'),
    erased = await guest('Restore erase'),
    control = await guest('Restore control');
  async function visit(person, operationId) {
    return person.client.mutation(reference('social:checkIn'), {
      operationId,
      venueId: 'validation:venue',
      occurredAt: Date.now(),
      timeZone: 'Europe/Oslo',
      audience: 'private',
      privacyRevision: 0,
    });
  }
  await visit(source, 'restore-source-visit');
  await visit(target, 'restore-target-visit');
  await visit(erased, 'restore-erased-visit');
  await visit(control, 'restore-control-visit');
  const backupAt = new Date().toISOString(),
    backup = path.join(working, 'older-snapshot.zip');
  await cli(['export', '--path', backup, '--env-file', envFile]);
  console.log('PASS: real pre-change snapshot exported through the pinned official CLI.');
  const offer = await source.client.mutation(reference('identity:offer'), { mode: 'transfer' });
  const claim = await target.client.mutation(reference('identity:claim'), {
    id: offer.id,
    token: offer.token,
    confirm: true,
  });
  await source.client.mutation(reference('identity:approve'), {
    id: offer.id,
    confirmation: claim.confirmation,
  });
  await target.client.mutation(reference('identity:acknowledge'), {
    id: offer.id,
    expectedDestination: target.id,
    credentialsPersisted: true,
  });
  await target.client.mutation(reference('identity:switchProfile'), {
    personId: target.id,
    expectedPersonId: source.id,
  });
  const preview = await target.client.query(reference('identityMerge:preview'), {
    sourceId: source.id,
  });
  await target.client.mutation(reference('identityMerge:begin'), {
    sourceId: source.id,
    previewHash: preview.hash,
    operationId: 'restore-proof-merge',
    confirm: true,
  });
  for (let i = 0; i < 300; i++) {
    const state = await target.client.query(reference('identityMerge:status'), {
      operationId: 'restore-proof-merge',
    });
    if (state?.state === 'complete') break;
    assert.notEqual(state?.state, 'blocked');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.equal(
    (
      await target.client.query(reference('identityMerge:status'), {
        operationId: 'restore-proof-merge',
      })
    ).state,
    'complete',
  );
  const receipt = await erased.client.mutation(reference('personalDeletion:begin'), {
    operationId: 'restore-erasure-proof',
    confirm: true,
  });
  for (let i = 0; i < 900; i++) {
    const state = await admin.query(reference('personalDeletion:status'), receipt);
    if (state.state === 'complete') break;
    assert.notEqual(state.state, 'blocked');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.equal(
    (await admin.query(reference('personalDeletion:status'), receipt)).state,
    'complete',
    JSON.stringify(await admin.query(reference('personalDeletion:status'), receipt)),
  );
  console.log('PASS: post-snapshot identity merge and tracked deletion completed.');
  await target.client.mutation(reference('social:restrictVisit'), {
    operationId: 'restore-target-visit',
    remove: false,
  });
  const expected = await target.client.query(reference('social:history'), {
    paginationOpts: { numItems: 50, cursor: null },
  });
  assert.equal(expected.page.length, 2);
  await cli(['env', 'set', 'GAUTE_RESTORE_MODE', '1', '--env-file', envFile]);
  const fence = await admin.mutation(reference('privacyLedger:fence'), {});
  const keyFile = path.join(working, 'restore-key.json'),
    checkpoint = path.join(working, 'current-privacy.enc.json');
  writeFileSync(
    keyFile,
    JSON.stringify({ active: 'isolated', keys: { isolated: randomBytes(32).toString('base64') } }),
    { mode: 0o600, flag: 'wx' },
  );
  const common = ['--key-file', keyFile, '--instance', instance, '--env-file', envFile];
  async function checkpointCommand(command, args) {
    try {
      const result = await execute(
        process.execPath,
        ['--import', 'tsx', 'scripts/privacy-checkpoint.mjs', command, ...common, ...args],
        {
          cwd: root,
          timeout: 600000,
          maxBuffer: 1024 * 1024,
          env: { ...process.env, EXPO_NO_DOTENV: '1' },
        },
      );
      return result.stdout;
    } catch (error) {
      const safe = String(error.stderr ?? error.message).replace(
        /(?:Convex|Bearer) [A-Za-z0-9._:=-]+/g,
        '[credential redacted]',
      );
      writeFileSync(path.join(root, 'output/strava-restore-private-error.log'), safe, {
        mode: 0o600,
      });
      throw Error(
        `Isolated checkpoint ${command} failed; private command output is withheld. Inspect the protected local proof log.`,
      );
    }
  }
  await checkpointCommand('export', ['--out', checkpoint]);
  console.log('PASS: encrypted current state checkpoint captured behind maintenance.');
  const verifyArgs = [
    '--checkpoint',
    checkpoint,
    '--maintenance-started-at',
    new Date(fence.startedAt).toISOString(),
    '--backup-created-at',
    backupAt,
  ];
  await checkpointCommand('verify', verifyArgs);
  await cli(['import', '--yes', '--replace-all', backup, '--env-file', envFile]);
  await assert.rejects(control.client.query(reference('people:me'), {}));
  await assert.rejects(target.client.query(reference('people:me'), {}));
  // The old snapshot really is pre-merge/pre-deletion; admission must fail.
  await assert.rejects(checkpointCommand('admit', verifyArgs));
  console.log('PASS: old backup admission denied while the independent fence stays closed.');
  await checkpointCommand('restore-security', [
    ...verifyArgs,
    '--work-dir',
    path.join(working, 'restore-tables'),
  ]);
  await checkpointCommand('admit', verifyArgs);
  await assert.rejects(control.client.query(reference('people:me'), {}));
  await cli(['env', 'set', 'GAUTE_RESTORE_MODE', '0', '--env-file', envFile]);
  assert.equal((await control.client.query(reference('people:me'), {})).id, control.id);
  assert.equal((await target.client.query(reference('people:me'), {})).id, target.id);
  assert.deepEqual(
    await target.client.query(reference('social:history'), {
      paginationOpts: { numItems: 50, cursor: null },
    }),
    expected,
  );
  await assert.rejects(source.client.query(reference('people:me'), {}));
  await assert.rejects(erased.client.query(reference('people:me'), {}));
  assert.equal(
    (await admin.query(reference('personalDeletion:status'), receipt)).state,
    'complete',
  );
  console.log(
    'PASS: official older snapshot import stays fenced; incomplete recovery cannot be admitted; complete encrypted current state restores exact merged private history, withdrawn visibility, source revocation and deletion while preserving an unrelated guest.',
  );
}
