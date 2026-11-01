import test from 'node:test';
import assert from 'node:assert/strict';
import { mergedLocalJournal } from '../src/lib/merged-local-journal';
import type { VisitJournalState, VisitInput, CachedVisit } from '../src/lib/social-visit-journal';
const at = Date.UTC(2026, 9, 23, 18);
const input = (operationId: string, occurredAt = at): VisitInput => ({
  operationId,
  occurredAt,
  venueId: 'v',
  timeZone: 'Europe/Oslo',
  audience: 'friends',
  privacyRevision: 7,
});
const visit = (operationId: string): CachedVisit => ({
  ...input(operationId),
  venueName: 'Place',
  endedAt: null,
});
const journal = (pending: VisitJournalState['pending'] = [], entries: CachedVisit[] = []) => ({
  version: 1 as const,
  revision: 2,
  pending,
  entries,
});
const empty = journal();
test('unknown pre-merge arrivals are fenced before private creation without changing the original hash input', () => {
  const source = journal([{ kind: 'create', input: input('old'), venueName: 'Place' }]);
  const result = mergedLocalJournal(
    empty,
    source,
    [],
    [],
    [{ operationId: 'old', mapped: 'merged', applied: false, removed: false }],
    5,
    at + 1,
  );
  assert.deepEqual(result.journal.pending, [
    {
      kind: 'end',
      operationId: 'merged',
      endedAt: at + 1,
      creation: { input: { ...input('old'), operationId: 'merged' }, venueName: 'Place' },
    },
  ]);
  assert.equal(result.journal.audiencePreference, 'private');
});
test('applied duplicate arrivals use the canonical visit and do not replay a different source privacy hash', () => {
  const source = journal(
    [{ kind: 'create', input: input('source'), venueName: 'Place' }],
    [visit('source')],
  );
  const result = mergedLocalJournal(
    empty,
    source,
    [],
    [],
    [
      {
        operationId: 'source',
        mapped: 'canonical',
        namespace: 'namespaced',
        applied: true,
        removed: false,
        visit: { ...visit('canonical'), audience: 'private', endedAt: at },
      },
    ],
    5,
    at + 1,
  );
  assert.deepEqual(result.journal.pending, []);
  assert.equal(result.journal.entries[0].operationId, 'canonical');
  assert.equal(result.journal.entries[0].audience, 'private');
});
test('privacy operation identity stays namespaced while visit withdrawal targets the deduplicated canonical visit', () => {
  const source = journal([
    {
      kind: 'withdraw',
      operationId: 'visit',
      creation: { input: input('visit'), venueName: 'Place' },
    },
  ]);
  const privacy = [
    {
      operationId: 'restriction',
      mode: 'stop-intent' as const,
      targetOperationId: 'visit',
      occurredAt: at,
      timeZone: 'Europe/Oslo',
    },
  ];
  const result = mergedLocalJournal(
    empty,
    source,
    privacy,
    [],
    [
      { operationId: 'restriction', mapped: 'restriction-ns', removed: false },
      {
        operationId: 'visit',
        mapped: 'canonical',
        namespace: 'visit-ns',
        applied: true,
        removed: false,
      },
    ],
    5,
    at + 1,
  );
  assert.deepEqual(result.journal.pending, [{ kind: 'withdraw', operationId: 'canonical' }]);
  assert.equal(result.privacy[0].operationId, 'restriction-ns');
  assert.equal(result.privacy[0].targetOperationId, 'visit-ns');
});
test('surviving device fences its own old offline arrivals while preserving post-merge choices', () => {
  const target = journal(
    [
      { kind: 'create', input: input('old'), venueName: 'Place' },
      { kind: 'create', input: input('new', at + 10), venueName: 'Place' },
    ],
    [visit('old'), { ...visit('new'), occurredAt: at + 10 }],
  );
  const result = mergedLocalJournal(target, empty, [], [], [], 5, at + 1);
  assert.equal(result.journal.pending[0].kind, 'end');
  assert.equal(result.journal.pending[1].kind, 'create');
  assert.equal(result.journal.entries.find((v) => v.operationId === 'old')?.audience, 'private');
  assert.equal(result.journal.entries.find((v) => v.operationId === 'new')?.audience, 'friends');
});
test('deleted visits cannot reappear and repeated partial copies remain idempotent', () => {
  const source = journal(
    [{ kind: 'create', input: input('old'), venueName: 'Place' }],
    [visit('old')],
  );
  const mappings = [{ operationId: 'old', mapped: 'merged', removed: true }];
  const first = mergedLocalJournal(
    journal([], [visit('merged')]),
    source,
    [],
    [],
    mappings,
    5,
    at + 1,
  );
  assert.deepEqual(first.journal.entries, []);
  assert.deepEqual(first.journal.pending, []);
  assert.deepEqual(mergedLocalJournal(first.journal, source, [], [], mappings, 5, at + 1), first);
});
test('corruption and queue capacity fail before the caller can clear the original queues', () => {
  assert.throws(
    () => mergedLocalJournal(empty, { ...empty, pending: [{}] as any }, [], [], [], 5, at),
    /Sharing is paused/,
  );
  const pending = Array.from({ length: 200 }, (_, i) => ({
    kind: 'withdraw' as const,
    operationId: `target-${i}`,
  }));
  assert.throws(
    () =>
      mergedLocalJournal(
        journal(pending),
        journal([{ kind: 'withdraw', operationId: 'source' }]),
        [],
        [],
        [{ operationId: 'source', mapped: 'merged', removed: false }],
        5,
        at,
      ),
    /pending work/,
  );
});
