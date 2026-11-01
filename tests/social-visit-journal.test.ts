import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createVisitJournal,
  journalVisits,
  type VisitInput,
  type CachedVisit,
} from '../src/lib/social-visit-journal';
const input: VisitInput = {
  operationId: 'visit-1',
  venueId: 'oslo:venue',
  occurredAt: Date.UTC(2026, 9, 23, 20),
  timeZone: 'Europe/Oslo',
  audience: 'private',
  privacyRevision: 0,
};
function fixture() {
  let saved: unknown = null,
    online = false,
    silent = false,
    ackFailure = false,
    clock = input.occurredAt;
  let held: Promise<void> | undefined, release: (() => void) | undefined;
  const rows = new Map<string, CachedVisit>();
  const deleted = new Set<string>(),
    withdrawn = new Set<string>();
  const calls: string[] = [];
  let revision = 0,
    tail: Promise<unknown> = Promise.resolve();
  const options = {
    now: () => clock,
    read: async () => structuredClone(saved),
    write: async (value: unknown) => {
      if (ackFailure && !(value as { pending: unknown[] }).pending.length) throw Error('disk');
      if (!silent) saved = structuredClone(value);
    },
    lock: <T>(work: () => Promise<T>) => {
      const result = tail.then(work, work);
      tail = result.catch(() => {});
      return result;
    },
    beforeFlush: async () => {
      calls.push('ghost');
    },
    beforeShare: async () => {
      calls.push('authorize');
    },
    create: async (value: VisitInput) => {
      calls.push('create:' + value.operationId);
      if (!online) throw Error('offline');
      await held;
      if (deleted.has(value.operationId)) return null;
      rows.set(value.operationId, {
        ...value,
        id: 'server:' + value.operationId,
        venueName: 'Venue',
        audience: withdrawn.has(value.operationId) ? 'private' : value.audience,
        endedAt: null,
      });
      revision++;
      return 'server:' + value.operationId;
    },
    restrict: async (operationId: string, remove: boolean) => {
      calls.push((remove ? 'delete:' : 'withdraw:') + operationId);
      if (!online) throw Error('offline');
      if (remove) {
        deleted.add(operationId);
        rows.delete(operationId);
      } else {
        withdrawn.add(operationId);
        const row = rows.get(operationId);
        if (row) rows.set(operationId, { ...row, audience: 'private' });
      }
      return { revision: ++revision };
    },
    end: async (operationId: string) => {
      calls.push('end:' + operationId);
      if (!online) throw Error('offline');
      if (!rows.has(operationId)) withdrawn.add(operationId);
      const row = rows.get(operationId);
      if (row) rows.set(operationId, { ...row, endedAt: clock });
      return { revision: ++revision };
    },
    reconcile: async (ids: string[]) => {
      if (!online) throw Error('offline');
      return { revision, page: ids.flatMap((id) => (rows.get(id) ? [rows.get(id)!] : [])) };
    },
    needsReview: () => false,
  };
  return {
    options,
    calls,
    rows,
    get saved() {
      return saved;
    },
    online: () => {
      online = true;
    },
    silent: (value: boolean) => {
      silent = value;
    },
    ackFailure: (value: boolean) => {
      ackFailure = value;
    },
    advance: (duration: number) => {
      clock += duration;
    },
    corrupt: (value: unknown) => {
      saved = value;
    },
    hold: () => {
      held = new Promise((resolve) => {
        release = resolve;
      });
    },
    release: () => release?.(),
  };
}
test('an offline private visit survives restart with its original night/time and syncs idempotently', async () => {
  const f = fixture(),
    q = createVisitJournal(f.options);
  await q.refresh();
  await q.save(input, 'Venue');
  await q.flush();
  assert.equal(journalVisits(q.getSnapshot())[0].pending, true);
  const restarted = createVisitJournal(f.options);
  await restarted.refresh();
  assert.equal(journalVisits(restarted.getSnapshot())[0].occurredAt, input.occurredAt);
  f.advance(14 * 3600000);
  f.online();
  await Promise.all([restarted.flush(), restarted.flush()]);
  assert.equal(f.rows.size, 1);
  assert.equal(f.rows.get(input.operationId)?.occurredAt, input.occurredAt);
  assert.equal(restarted.getSnapshot().pending.length, 0);
  assert.equal(journalVisits(restarted.getSnapshot())[0].pending, false);
});
test('expired friend sharing requires review and can be saved privately without changing original input', async () => {
  const f = fixture(),
    q = createVisitJournal(f.options);
  await q.save({ ...input, audience: 'friends' }, 'Venue');
  f.advance(6 * 60000);
  f.online();
  await q.flush();
  assert.equal(f.rows.size, 0);
  assert.equal(journalVisits(q.getSnapshot())[0].review, true);
  await q.restrict(input.operationId, false);
  await q.flush();
  assert.equal(f.rows.get(input.operationId)?.audience, 'private');
  assert.equal(f.rows.get(input.operationId)?.occurredAt, input.occurredAt);
  assert.ok(f.calls.indexOf('withdraw:visit-1') < f.calls.indexOf('create:visit-1'));
});
test('deleting an unsent visit creates a server fence before other visits and never recreates it', async () => {
  const f = fixture(),
    q = createVisitJournal(f.options);
  await q.save(input, 'Venue');
  await q.save({ ...input, operationId: 'visit-2' }, 'Venue');
  await q.restrict('visit-1', true);
  f.online();
  await q.flush();
  assert.equal(f.rows.has('visit-1'), false);
  assert.equal(f.rows.has('visit-2'), true);
  assert.ok(f.calls.indexOf('delete:visit-1') < f.calls.indexOf('create:visit-2'));
  assert.equal(f.calls[0], 'ghost');
});
test('a delete queued during a provider request wins over the late creation result', async () => {
  const f = fixture(),
    q = createVisitJournal(f.options);
  f.online();
  f.hold();
  await q.save(input, 'Venue');
  const flushing = q.flush();
  while (!f.calls.includes('create:visit-1')) await new Promise((resolve) => setImmediate(resolve));
  await q.restrict('visit-1', true);
  assert.equal(journalVisits(q.getSnapshot()).length, 0);
  f.release();
  await flushing;
  assert.equal(f.rows.size, 0);
  assert.equal(journalVisits(q.getSnapshot()).length, 0);
});
test('acknowledgement storage failure retains the operation and retry does not duplicate history', async () => {
  const f = fixture(),
    q = createVisitJournal(f.options);
  await q.save(input, 'Venue');
  f.online();
  f.ackFailure(true);
  await q.flush();
  assert.equal(q.getSnapshot().pending.length, 1);
  f.ackFailure(false);
  await q.flush();
  assert.equal(q.getSnapshot().pending.length, 0);
  assert.equal(f.rows.size, 1);
});
test('silent storage loss is detected, and retained deletion intent keeps sharing blocked', async () => {
  const f = fixture(),
    q = createVisitJournal(f.options);
  await q.save(input, 'Venue');
  f.online();
  await q.flush();
  f.silent(true);
  await assert.rejects(q.restrict('visit-1', true));
  assert.equal(journalVisits(q.getSnapshot()).length, 0);
  await assert.rejects(q.assertCanShare());
  f.silent(false);
  await q.flush();
  assert.equal(f.rows.size, 0);
  await q.assertCanShare();
});
test('monotonic server revisions prevent old cached pages from resurrecting acknowledged deletion', async () => {
  const f = fixture(),
    q = createVisitJournal(f.options);
  f.online();
  await q.save(input, 'Venue');
  await q.flush();
  const stale = { revision: q.getSnapshot().revision, page: [f.rows.get('visit-1')!] };
  await q.restrict('visit-1', true);
  await q.flush();
  await q.mergePage(stale);
  assert.equal(journalVisits(q.getSnapshot()).length, 0);
});
test('corrupt saved journals stop writes and disclosures rather than discarding private history', async () => {
  const f = fixture();
  f.corrupt({ version: 1, revision: 0, entries: [{ operationId: 'broken' }], pending: [] });
  const q = createVisitJournal(f.options);
  await q.refresh();
  assert.equal(q.getSnapshot().ready, false);
  await assert.rejects(q.save(input, 'Venue'));
  await assert.rejects(q.assertCanShare());
  assert.equal(f.calls.length, 0);
});
test('separate queues sharing an owner lock preserve each other’s operations', async () => {
  const f = fixture(),
    left = createVisitJournal(f.options),
    right = createVisitJournal(f.options);
  await Promise.all([
    left.save(input, 'Venue'),
    right.save({ ...input, operationId: 'visit-2' }, 'Venue'),
  ]);
  await left.refresh();
  assert.equal(journalVisits(left.getSnapshot()).length, 2);
});

test('an offline departure survives restart and precedes all queued disclosures', async () => {
  const f = fixture(),
    q = createVisitJournal(f.options);
  await q.refresh();
  await q.save({ ...input, audience: 'friends' }, 'Venue');
  await q.end(input.operationId);
  assert.ok(journalVisits(q.getSnapshot())[0].endedAt);
  await q.flush();
  const restarted = createVisitJournal(f.options);
  await restarted.refresh();
  assert.equal(restarted.getSnapshot().pending[0].kind, 'end');
  await restarted.save({ ...input, operationId: 'later-visit' }, 'Venue');
  f.online();
  await restarted.flush();
  assert.equal(restarted.getSnapshot().pending.length, 0);
  assert.ok(f.calls.indexOf('end:visit-1') < f.calls.indexOf('create:visit-1'));
  assert.ok(f.calls.indexOf('end:visit-1') < f.calls.indexOf('create:later-visit'));
  assert.equal(f.rows.get(input.operationId)!.audience, 'private');
});

test('a late arrival response cannot overwrite a departure queued while it was in flight', async () => {
  const f = fixture(),
    q = createVisitJournal(f.options);
  await q.refresh();
  f.online();
  f.hold();
  await q.save({ ...input, audience: 'friends' }, 'Venue');
  const sending = q.flush();
  while (!f.calls.includes('create:visit-1')) await new Promise((resolve) => setImmediate(resolve));
  await q.end(input.operationId);
  assert.ok(journalVisits(q.getSnapshot())[0].endedAt);
  f.release();
  await sending;
  assert.equal(q.getSnapshot().pending.length, 0);
  assert.ok(f.calls.includes('end:visit-1'));
});

test('unchanged history uses one revision probe, while a remote deletion triggers bounded reconciliation', async () => {
  const f = fixture(),
    sizes: number[] = [];
  const entries = Array.from({ length: 201 }, (_, n) => ({
    ...input,
    operationId: 'cached-' + n,
    id: 'server-' + n,
    venueName: 'Venue',
    endedAt: null,
  }));
  for (const row of entries) f.rows.set(row.operationId, row);
  f.corrupt({ version: 1, revision: 0, entries, pending: [] });
  f.online();
  const q = createVisitJournal({
    ...f.options,
    reconcile: async (ids) => {
      sizes.push(ids.length);
      return f.options.reconcile(ids);
    },
  });
  await q.refresh();
  await q.flush();
  assert.deepEqual(sizes, [0, 100, 100, 1]);
  sizes.length = 0;
  await q.flush();
  assert.deepEqual(sizes, [0]);
  await f.options.restrict('cached-0', true);
  sizes.length = 0;
  await q.flush();
  assert.deepEqual(sizes, [0, 100, 100, 1]);
  assert.equal(
    journalVisits(q.getSnapshot()).some((row) => row.operationId === 'cached-0'),
    false,
  );
});

test('an explicit audience preference persists with the owner journal without changing pending publication intent', async () => {
  const f = fixture(),
    q = createVisitJournal(f.options);
  await q.refresh();
  await q.save(input, 'Venue');
  await q.setAudiencePreference('friends');
  const restarted = createVisitJournal(f.options);
  await restarted.refresh();
  assert.equal(restarted.getSnapshot().audiencePreference, 'friends');
  assert.equal(journalVisits(restarted.getSnapshot())[0].audience, 'private');
});
