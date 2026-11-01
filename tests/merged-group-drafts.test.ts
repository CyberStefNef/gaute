import test from 'node:test';
import assert from 'node:assert/strict';
import {
  preserveMergedGroupDraft,
  mergedGroupDraftIndex,
  mergedGroupDraftKey,
} from '../src/lib/merged-group-drafts';
import type { SharedSession } from '../src/lib/shared-protocol';
const scope = 'https://test.example';
const saved: SharedSession = {
  token: 'a'.repeat(43),
  memberToken: 'b'.repeat(43),
  memberId: 'original',
  memberName: 'Original',
  installationId: 'device',
  baseUrl: 'https://gaute.beer',
  snapshot: { revision: 1, items: [] },
  outbox: [{ id: 'offline', itemId: 'item', type: 'remove', memberId: 'original', occurredAt: 1 }],
};
function fixture(drop?: string) {
  const values = new Map<string, unknown>([
    [`identitySession:${scope}:source`, structuredClone(saved)],
  ]);
  return {
    values,
    io: {
      readState: async <T>(key: string) => structuredClone(values.get(key) ?? null) as T | null,
      writeState: async (key: string, value: unknown) => {
        if (key !== drop) values.set(key, structuredClone(value));
      },
    },
  };
}
test('merge preserves the exact member and operation IDs before clearing source work; retries are idempotent', async () => {
  const { io, values } = fixture();
  await preserveMergedGroupDraft(scope, 'target', 'source', io);
  assert.deepEqual(
    (values.get(mergedGroupDraftKey(scope, 'target', 'source')) as SharedSession).outbox,
    saved.outbox,
  );
  assert.deepEqual((values.get(`identitySession:${scope}:source`) as SharedSession).outbox, []);
  assert.equal((values.get(mergedGroupDraftIndex(scope, 'target')) as unknown[]).length, 1);
  await preserveMergedGroupDraft(scope, 'target', 'source', io);
  assert.deepEqual(
    (values.get(mergedGroupDraftKey(scope, 'target', 'source')) as SharedSession).outbox,
    saved.outbox,
  );
});
test('failed durable destination or index writes retain original pending group changes', async () => {
  for (const key of [
    mergedGroupDraftKey(scope, 'target', 'source'),
    mergedGroupDraftIndex(scope, 'target'),
  ]) {
    const { io, values } = fixture(key);
    await assert.rejects(
      preserveMergedGroupDraft(scope, 'target', 'source', io),
      /original remains/,
    );
    assert.deepEqual(
      (values.get(`identitySession:${scope}:source`) as SharedSession).outbox,
      saved.outbox,
    );
  }
});
