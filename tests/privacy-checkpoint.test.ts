import test from 'node:test';
import schema from '../convex/schema';
import { securityTables } from '../convex/privacySecurity';
import assert from 'node:assert/strict';
import {
  sealPrivacyCheckpoint,
  openPrivacyCheckpoint,
} from '../server/maintenance/privacy-checkpoint';
const at = Date.UTC(2026, 9, 23),
  ring = { active: 'one', keys: { one: Buffer.alloc(32, 43).toString('base64') } },
  conditions = {
    sourceInstance: 'isolated-test',
    maintenanceStartedAt: at,
    backupCreatedAt: at - 86400000,
    now: at,
  };
const value = {
  version: 1 as const,
  sourceInstance: 'isolated-test',
  generatedAt: at,
  retainedFrom: 0,
  records: [
    { kind: 'merge', ownerId: 'source', otherId: 'canonical' },
    { kind: 'delete', ownerId: 'canonical' },
  ],
};
test('administrative checkpoints are confidential, authenticated, source-bound and cover the maintenance fence', () => {
  const sealed = sealPrivacyCheckpoint(value, ring);
  assert.ok(!JSON.stringify(sealed).includes('canonical'));
  assert.deepEqual(openPrivacyCheckpoint(sealed, ring, conditions), value);
  assert.notEqual(sealPrivacyCheckpoint(value, ring).nonce, sealed.nonce);
  for (const next of [
    { ...sealed, body: sealed.body.slice(0, -4) + 'AAAA' },
    { ...sealed, sourceInstance: 'another' },
    { ...sealed, tag: Buffer.alloc(16).toString('base64') },
  ])
    assert.throws(() => openPrivacyCheckpoint(next, ring, conditions), /admission denied/);
});
test('stale, missing, aged-out, future and incomplete privacy checkpoints never permit an old backup to be admitted', () => {
  for (const next of [
    { ...value, generatedAt: at - 1 },
    { ...value, generatedAt: at + 120001 },
    { ...value, retainedFrom: at },
  ])
    assert.throws(
      () => openPrivacyCheckpoint(sealPrivacyCheckpoint(next, ring), ring, conditions),
      /admission denied/,
    );
  assert.throws(
    () =>
      openPrivacyCheckpoint(sealPrivacyCheckpoint(value, ring), ring, {
        ...conditions,
        backupCreatedAt: at - 15 * 86400000,
      }),
    /admission denied/,
  );
  assert.throws(() => openPrivacyCheckpoint({}, ring, conditions), /admission denied/);
});

test('administrative restore coverage includes every application table except the independent maintenance fence', () => {
  assert.deepEqual(
    [...securityTables].sort(),
    Object.keys(schema.tables)
      .filter((name) => name !== 'dataMaintenance')
      .sort(),
  );
});
