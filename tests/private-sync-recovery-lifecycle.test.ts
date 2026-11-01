import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { transformSync } from 'esbuild';
import { localIdentityExport } from '../src/lib/local-identity-export';
import { privateLocalRecovery, privateLocalEdit } from '../src/lib/private-local-edits';
import type { PrivateSyncState } from '../src/lib/private-sync-state';

const base = (): PrivateSyncState => ({
  version: 1,
  plan: [],
  settings: { appearance: 'system', language: 'system', city: 'oslo', showRestrictedVenues: false },
  audience: 'private',
});

test('a stopped owner keeps exportable recovery data without applying it to another profile', async () => {
  const values = new Map<string, unknown>();
  const make = (owner: string) => {
    const key = `privateSync:https://gaute.beer:${owner}:recovery`;
    return privateLocalRecovery(owner, {
      read: async () => structuredClone(values.get(key) ?? null) as PrivateSyncState | null,
      write: async (data) => {
        values.set(key, structuredClone(data));
      },
      complete: async () => {
        values.set(key, null);
      },
    });
  };
  const a = make('a');
  await assert.rejects(
    a.apply(
      base(),
      async () => {
        privateLocalEdit(
          () => assert.fail('Projected actions must not execute against partial cloud state'),
          (data) => ({ ...data, audience: 'friends' }),
        );
        throw Error('Apply failed');
      },
      async () => {
        throw Error('Rollback failed');
      },
    ),
    /Rollback failed/,
  );
  await a.release();
  const b = make('b');
  assert.equal(
    await b.recover(async () => assert.fail('A recovery must never be applied to B')),
    false,
  );
  const exported = await localIdentityExport('https://gaute.beer', 'b', ['a'], {
    readState: async <T>(key: string) => structuredClone(values.get(key) ?? null) as T | null,
  });
  assert.equal((exported[1].pendingPrivateSyncRecovery as PrivateSyncState).audience, 'friends');
  let recovered: PrivateSyncState | undefined;
  assert.equal(
    await make('a').recover(async (data) => {
      recovered = data;
    }),
    true,
  );
  assert.equal(recovered?.audience, 'friends');
  assert.equal(values.get('privateSync:https://gaute.beer:a:recovery'), null);
});

function deletionRuntime(values: Map<string, unknown>, fail: () => boolean, silent = false) {
  const code = transformSync(readFileSync('src/lib/social-auth-runtime.ts', 'utf8'), {
    loader: 'ts',
    format: 'cjs',
  }).code;
  const require = createRequire(new URL('../src/lib/social-auth-runtime.ts', import.meta.url));
  const module = { exports: {} as { createSocialAuthRuntime: (...args: any[]) => any } };
  new Function('require', 'module', 'exports', code)(
    (name: string) =>
      name === './storage'
        ? {
            readState: async (key: string) => structuredClone(values.get(key) ?? null),
            writeState: async (key: string, value: unknown) => {
              if (key.endsWith(':recovery') && fail()) {
                if (silent) return;
                throw Error('Recovery cleanup disk failure');
              }
              values.set(key, structuredClone(value));
            },
          }
        : require(name),
    module,
    module.exports,
  );
  return module.exports.createSocialAuthRuntime('https://gaute.beer', {
    getSession: async () => assert.fail('A saved deletion receipt needs no new provider session'),
    createAnonymousSession: async () => assert.fail('No new provider session'),
    token: async () => assert.fail('A saved deletion receipt needs no network request'),
    hasCredential: () => false,
    assertHealthy() {},
  });
}

for (const silent of [false, true])
  test(`deletion clears all owned recovery snapshots and keeps its fence on ${silent ? 'unverified' : 'failed'} cleanup`, async () => {
    const deletionKey = 'socialDeletion:https://gaute.beer';
    const deletion = {
      version: 1,
      operationId: 'saved-deletion-operation',
      createdAt: 1,
      receipt: 'r'.repeat(43),
      localOwners: ['owner', 'merged-source'],
    };
    const values = new Map<string, unknown>([
      [deletionKey, deletion],
      ['privateSync:https://gaute.beer:owner:recovery', base()],
      ['privateSync:https://gaute.beer:merged-source:recovery', { ...base(), audience: 'friends' }],
      ['privateSync:https://gaute.beer:unrelated:recovery', { ...base(), audience: 'group' }],
      [
        'privateSync:https://gaute.beer:owner:recoveryVersions',
        {
          version: 1,
          entries: [
            { id: 'embedded', savedAt: 1, data: base() },
            { id: 'legacy', savedAt: 2 },
          ],
        },
      ],
      [
        'privateSync:https://gaute.beer:owner:recoveryVersion:legacy',
        { ...base(), audience: 'friends' },
      ],
      ['privateSync:https://gaute.beer:owner:recoveryComplete', { id: 'embedded' }],
      [
        'privateLocalRevision:https://gaute.beer',
        { owner: 'owner', writer: 'old-realm', revision: 1 },
      ],
    ]);
    let fail = true;
    const runtime = deletionRuntime(values, () => fail, silent);
    await assert.rejects(runtime.deleteData(), /cleanup disk failure|could not be verified/);
    assert.deepEqual(values.get(deletionKey), deletion);
    assert.ok(values.get('privateSync:https://gaute.beer:owner:recovery'));
    fail = false;
    await runtime.deleteData();
    assert.equal(values.get('privateSync:https://gaute.beer:owner:recovery'), null);
    assert.equal(values.get('privateSync:https://gaute.beer:merged-source:recovery'), null);
    assert.equal(values.get('privateSync:https://gaute.beer:owner:recoveryVersions'), null);
    assert.equal(values.get('privateSync:https://gaute.beer:owner:recoveryComplete'), null);
    assert.equal(values.get('privateSync:https://gaute.beer:owner:recoveryVersion:legacy'), null);
    assert.equal(values.get('privateLocalRevision:https://gaute.beer'), null);
    assert.ok(values.get('privateSync:https://gaute.beer:unrelated:recovery'));
    assert.deepEqual(
      values.get(deletionKey),
      deletion,
      'Final deletion acknowledgement owns fence removal',
    );
    runtime.close();
  });
