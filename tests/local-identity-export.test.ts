import test from 'node:test';
import assert from 'node:assert/strict';
import { localIdentityExport } from '../src/lib/local-identity-export';
import type { PrivateSyncState } from '../src/lib/private-sync-state';
test('local export includes owned merged drafts and saved personal versions without session or group credentials or other members’ snapshots', async () => {
  const values = new Map<string, unknown>([
    [
      'identitySession:https://gaute.beer:source',
      {
        token: 'private-invite',
        memberToken: 'private-member',
        adminToken: 'private-admin',
        memberName: 'Mine',
        snapshot: { items: [{ note: 'another member snapshot' }] },
        outbox: [
          {
            id: 'operation',
            itemId: 'item',
            type: 'patch',
            memberId: 'mine',
            patch: { note: 'Own offline note', token: 'must-not-export' },
          },
        ],
      },
    ],
    [
      'identityLocal:https://gaute.beer:source',
      { version: 1, plan: [{ note: 'My private stop' }], profile: { displayName: 'Mine' } },
    ],
    ['privateSync:https://gaute.beer:target:drafts', [{ data: { plan: [] } }]],
    ['privateSync:https://gaute.beer:source:recovery', { plan: [{ note: 'Recovered edit' }] }],
  ]);
  const result = await localIdentityExport('https://gaute.beer', 'target', ['source'], {
    readState: async <T>(key: string) => structuredClone(values.get(key) ?? null) as T | null,
  });
  const text = JSON.stringify(result);
  assert.ok(text.includes('Own offline note'));
  assert.ok(text.includes('My private stop'));
  assert.deepEqual(result[1].pendingPrivateSyncRecovery, {
    plan: [{ note: 'Recovered edit' }],
  });
  assert.equal(result[0].pendingPrivateSyncRecovery, null);
  for (const excluded of [
    'private-invite',
    'private-member',
    'private-admin',
    'another member snapshot',
    'must-not-export',
  ])
    assert.ok(!text.includes(excluded));
});

test('credentials in a pending private recovery snapshot also prevent export', async () => {
  await assert.rejects(
    localIdentityExport('https://gaute.beer', 'target', [], {
      readState: async <T>(key: string) =>
        key.endsWith(':recovery') ? ({ settings: { accessToken: 'private' } } as T) : null,
    }),
    /credential field/,
  );
});

test('unexpected credentials in archived personal versions stop export before an artifact can be created', async () => {
  await assert.rejects(
    localIdentityExport('https://gaute.beer', 'target', [], {
      readState: async <T>(key: string) =>
        key.endsWith(':drafts') ? ([{ data: { clientSecret: 'private' } }] as T) : null,
    }),
    /credential field/,
  );
});

test('immutable recovery versions remain exportable after checkpoint failure and completion names only its exact version', async () => {
  const key = 'privateSync:https://gaute.beer:target';
  const data: PrivateSyncState = {
    version: 1,
    plan: [],
    favorites: ['saved-edit'],
    settings: { appearance: 'light', language: 'en', city: 'oslo', showRestrictedVenues: false },
    audience: 'private',
  };
  const values = new Map<string, unknown>([
    [key + ':recovery', { ...data, favorites: [] }],
    [key + ':recoveryVersions', { version: 1, entries: [{ id: 'edited', savedAt: 1, data }] }],
    [key + ':recoveryComplete', { id: 'older' }],
  ]);
  const io = {
    readState: async <T>(name: string) => structuredClone(values.get(name) ?? null) as T | null,
  };
  const pending = await localIdentityExport('https://gaute.beer', 'target', [], io);
  assert.deepEqual(pending[0].pendingPrivateSyncRecovery, data);
  assert.deepEqual(pending[0].savedDeviceVersions, [{ savedAt: 1, data }]);
  values.set(key + ':recoveryComplete', { id: 'edited' });
  const complete = await localIdentityExport('https://gaute.beer', 'target', [], io);
  assert.equal(complete[0].pendingPrivateSyncRecovery, null);
  assert.deepEqual(complete[0].savedDeviceVersions, [{ savedAt: 1, data }]);
});
