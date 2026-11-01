import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createPrivacyQueue,
  pendingGhostMode,
  type PrivacyRestriction,
} from '../src/lib/social-privacy-queue';
const input: PrivacyRestriction = {
  operationId: 'restriction-1',
  mode: 'tonight',
  occurredAt: Date.UTC(2026, 9, 23, 20),
  timeZone: 'Europe/Oslo',
};
function fixture() {
  let saved: PrivacyRestriction[] = [],
    offline = true,
    writeFails = false,
    acknowledgementsFail = false;
  const sent: PrivacyRestriction[] = [];
  const options = {
    read: async () => structuredClone(saved),
    write: async (value: readonly PrivacyRestriction[]) => {
      if (writeFails || (acknowledgementsFail && !value.length)) throw Error('storage unavailable');
      saved = structuredClone([...value]);
    },
    lock: async <T>(work: () => Promise<T>) => work(),
    send: async (value: PrivacyRestriction) => {
      sent.push(value);
      if (offline) throw Error('offline');
    },
  };
  return {
    options,
    sent,
    get saved() {
      return saved;
    },
    setOnline: () => {
      offline = false;
    },
    failWrites: (value: boolean) => {
      writeFails = value;
    },
    failAcks: (value: boolean) => {
      acknowledgementsFail = value;
    },
  };
}
test('Ghost is restricted immediately, survives restart offline and blocks disclosures until acknowledgement', async () => {
  const f = fixture(),
    q = createPrivacyQueue(f.options);
  const saving = q.restrict(input);
  assert.equal(pendingGhostMode(q.getSnapshot(), input.occurredAt), 'tonight');
  await assert.rejects(q.assertCanShare(), /Waiting/);
  await saving;
  await q.flush();
  assert.deepEqual(f.saved, [input]);
  const restarted = createPrivacyQueue(f.options);
  await restarted.refresh();
  await assert.rejects(restarted.assertCanShare(), /Waiting/);
  f.setOnline();
  await Promise.all([restarted.flush(), restarted.flush()]);
  assert.deepEqual(f.saved, []);
  await restarted.assertCanShare();
  assert.deepEqual(f.sent, [input, input]);
});
test('a failed acknowledgement retains the same operation for safe server retry', async () => {
  const f = fixture(),
    q = createPrivacyQueue(f.options);
  f.setOnline();
  await q.restrict(input);
  f.failAcks(true);
  await q.flush();
  await assert.rejects(q.assertCanShare(), /Waiting/);
  assert.deepEqual(f.saved, [input]);
  f.failAcks(false);
  await q.flush();
  assert.deepEqual(f.sent, [input, input]);
  await q.assertCanShare();
});
test('storage failure keeps the local restriction and cannot be reported as remotely hidden', async () => {
  const f = fixture(),
    q = createPrivacyQueue(f.options);
  f.failWrites(true);
  await assert.rejects(q.restrict(input), /Sharing is paused/);
  assert.equal(pendingGhostMode(q.getSnapshot(), input.occurredAt), 'tonight');
  assert.equal(q.getSnapshot().ready, false);
  assert.deepEqual(f.sent, []);
  f.failWrites(false);
  await q.flush();
  assert.deepEqual(f.saved, [input]);
  assert.match(q.getSnapshot().error, /Waiting for connection/);
});
test('reconnection after 06:00 retains the original timestamp and a second queued restriction', async () => {
  const f = fixture(),
    q = createPrivacyQueue(f.options);
  await q.restrict(input);
  const indefinite = { ...input, operationId: 'restriction-2', mode: 'indefinite' as const };
  await q.restrict(indefinite);
  assert.equal(
    pendingGhostMode({ ...q.getSnapshot(), pending: [input] }, input.occurredAt + 12 * 60 * 60_000),
    'off',
  );
  f.setOnline();
  await q.flush();
  assert.deepEqual(f.sent, [input, indefinite]);
  assert.deepEqual(f.saved, []);
});
test('corrupt persisted privacy state fails closed instead of being discarded', async () => {
  const f = fixture(),
    q = createPrivacyQueue({
      ...f.options,
      read: async () => [{ ...input, timeZone: 'Invalid/Zone' }],
    });
  await assert.rejects(q.refresh(), /Sharing is paused/);
  await assert.rejects(q.assertCanShare(), /Sharing is paused/);
});

test('a storage adapter that silently drops privacy writes cannot acknowledge or enable sharing', async () => {
  const f = fixture(),
    q = createPrivacyQueue({ ...f.options, write: async () => {} });
  await assert.rejects(q.restrict(input));
  await assert.rejects(q.assertCanShare());
  assert.equal(q.getSnapshot().pending.length, 1);
  await q.flush();
  assert.equal(f.sent.length, 0);
});

test('a queued status cancellation survives restart without enabling Ghost mode', async () => {
  let saved: PrivacyRestriction[] = [],
    online = false;
  const sent: PrivacyRestriction[] = [];
  const options = {
    read: async () => structuredClone(saved),
    write: async (rows: readonly PrivacyRestriction[]) => {
      saved = structuredClone([...rows]);
    },
    lock: async <T>(work: () => Promise<T>) => work(),
    send: async (row: PrivacyRestriction) => {
      if (!online) throw Error('offline');
      sent.push(row);
    },
  };
  const first = createPrivacyQueue(options);
  await first.refresh();
  await first.restrict({ ...input, mode: 'stop-intent', targetOperationId: 'original-status' });
  await first.flush();
  assert.equal(pendingGhostMode(first.getSnapshot(), input.occurredAt), 'off');
  const second = createPrivacyQueue(options);
  await second.refresh();
  await assert.rejects(second.assertCanShare());
  online = true;
  await second.flush();
  assert.equal(sent[0].targetOperationId, 'original-status');
  assert.equal(second.getSnapshot().pending.length, 0);
});
