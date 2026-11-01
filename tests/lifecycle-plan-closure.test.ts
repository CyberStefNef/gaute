import test from 'node:test';
import assert from 'node:assert/strict';
import { createAppStore, sharedState } from '../src/lib/app-state';
import {
  inviteUrl,
  SHARED_BASE_URL,
  visibleItems,
  type SharedItem,
  type SharedSession,
} from '../src/lib/shared-protocol';
import { lifecycleHarness } from './lifecycle-boundary-fixture';

const row = (id: string, rank: number, done = false): SharedItem => ({
  id,
  venueId: id,
  venue: id,
  beer: 'Lager',
  price: 59,
  ml: 500,
  condition: 'Regular price',
  note: '',
  done,
  rank,
  addedAt: '2026-10-29',
});
async function mount() {
  const h = await lifecycleHarness(async ({ queue }, host) => {
    await queue.apply(
      host.token,
      ['a', 'b', 'c'].map((id, rank) => ({
        id: 'seed-' + id,
        type: 'add' as const,
        itemId: id,
        item: row(id, rank, id === 'c'),
      })),
      host,
    );
  });
  const store = createAppStore({
    shared: h.shared,
    readState: async <T>(key: string) => structuredClone(h.state.get(key) ?? null) as T | null,
    writeState: async (key, value) => {
      h.state.set(key, structuredClone(value));
    },
    record() {},
    onAdd() {},
    profileName: () => 'Host',
    planReadable: () => true,
    flushPlan: async () => {},
    flushVisibility: async () => {},
    setShowRestrictedVenues() {},
  });
  h.shared.setListener((plan) => store.setState({ ...sharedState(h.shared), plan: plan ?? [] }));
  store.setState({ ready: true, plan: visibleItems(h.shared.session!.snapshot) });
  return { ...h, store };
}
type Harness = Awaited<ReturnType<typeof mount>>;
type Scenario = {
  id: string;
  run: (h: Harness) => void;
  check: (h: Harness) => Promise<void>;
};
const order = async (h: Harness) => visibleItems(await h.snapshot()).map((item) => item.venueId);
const scenarios: Scenario[] = [
  {
    id: 'add',
    run: (h) => {
      assert.equal(
        h.store.getState().add({
          id: 'new',
          name: 'New',
          city: 'oslo',
          address: 'Street',
          latitude: 59.9,
          longitude: 10.7,
          offers: [],
        }),
        true,
      );
    },
    check: async (h) => assert.deepEqual(await order(h), ['a', 'b', 'c', 'new']),
  },
  {
    id: 'beerCount',
    run: (h) => h.store.getState().countBeer('a', 1),
    check: async (h) =>
      assert.equal(
        (await h.snapshot()).items.find((item) => item.id === 'a')!.beerCounts?.[h.host.memberId],
        1,
      ),
  },
  {
    id: 'patch.done',
    run: (h) => h.store.getState().toggle('a'),
    check: async (h) =>
      assert.equal((await h.snapshot()).items.find((item) => item.id === 'a')!.done, true),
  },
  {
    id: 'patch.note',
    run: (h) => h.shared.patch('a', { note: 'Meet outside' }),
    check: async (h) =>
      assert.equal(
        (await h.snapshot()).items.find((item) => item.id === 'a')!.note,
        'Meet outside',
      ),
  },
  {
    id: 'patch.rank',
    run: (h) => h.shared.patch('b', { rank: -1 }),
    check: async (h) => assert.deepEqual(await order(h), ['b', 'a', 'c']),
  },
  {
    id: 'remove',
    run: (h) => h.store.getState().remove('a'),
    check: async (h) => assert.deepEqual(await order(h), ['b', 'c']),
  },
  {
    id: 'move',
    run: (h) => h.store.getState().move('b', -1),
    check: async (h) => assert.deepEqual(await order(h), ['b', 'a', 'c']),
  },
  {
    id: 'reorderBar',
    run: (h) => h.store.getState().reorderBar('b', 'a', false),
    check: async (h) => assert.deepEqual(await order(h), ['b', 'a', 'c']),
  },
  {
    id: 'moveBar',
    run: (h) => h.store.getState().moveBar('b', -1),
    check: async (h) => assert.deepEqual(await order(h), ['b', 'a', 'c']),
  },
  {
    id: 'clearDone',
    run: (h) => h.store.getState().clearDone(),
    check: async (h) => assert.deepEqual(await order(h), ['a', 'b']),
  },
];
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 5));
async function until(predicate: () => boolean) {
  for (let attempt = 0; attempt < 2000; attempt++) {
    if (predicate()) return;
    await settle();
  }
  assert.fail('Controller never reached the expected boundary');
}
async function drain(h: Harness, shared = h.shared) {
  shared.setActive(true);
  await shared.sync();
  await shared.flushForRestart();
  shared.setActive(false);
  assert.equal(shared.pending, 0);
}

for (const scenario of scenarios) {
  for (const fault of [
    'before request',
    'mutation response',
    'snapshot query',
    'local save',
  ] as const) {
    test(`shared plan ${scenario.id}: ${fault} preserves the original operation through retry and restart`, async () => {
      const h = await mount();
      try {
        const baseline = await h.snapshot();
        if (fault === 'local save') h.failSave(1);
        scenario.run(h);
        const ids = h.shared.session!.outbox.map((op) => op.id);
        assert.ok(ids.length > 0);
        if (fault === 'local save') {
          await until(() => h.shared.error.includes('Could not save'));
          assert.deepEqual(await h.snapshot(), baseline);
          assert.deepEqual(
            h.shared.session!.outbox.map((op) => op.id),
            ids,
          );
          await h.shared.flushForRestart();
        } else {
          await h.shared.flushForRestart();
          h.arm(fault);
          h.shared.setActive(true);
          await until(() => !!h.shared.error);
          h.shared.setActive(false);
          assert.deepEqual(
            h.shared.session!.outbox.map((op) => op.id),
            ids,
          );
          if (fault === 'before request') assert.deepEqual(await h.snapshot(), baseline);
          else await scenario.check(h);
        }
        const saved = h.state.get('convexSession') as SharedSession;
        assert.deepEqual(
          saved.outbox.map((op) => op.id),
          ids,
        );
        const restarted = await h.reload();
        assert.deepEqual(
          restarted.session!.outbox.map((op) => op.id),
          ids,
        );
        await drain(h, restarted);
        await scenario.check(h);
        assert.equal((h.state.get('convexSession') as SharedSession).outbox.length, 0);
        const records = await h.t.run((ctx) => ctx.db.query('operations').collect());
        for (const id of ids) assert.equal(records.filter((record) => record.key === id).length, 1);
        assert.deepEqual((await h.reload()).session!.snapshot, await h.snapshot());
      } finally {
        h.shared.setActive(false);
        h.close();
      }
    });
  }

  test(`shared plan ${scenario.id}: pending edits prevent identity cutover and deletion revokes retry authority`, async () => {
    const h = await mount();
    try {
      scenario.run(h);
      await h.shared.flushForRestart();
      const original = h.shared.session!;
      const ids = original.outbox.map((op) => op.id);
      const other = await h.queue.create('Another group');
      await assert.rejects(
        () => h.shared.join(inviteUrl(SHARED_BASE_URL, other.token)),
        /pending changes/,
      );
      assert.equal(h.shared.session, original);
      assert.deepEqual(
        original.outbox.map((op) => op.id),
        ids,
      );
      assert.deepEqual(
        (h.state.get('convexSession') as SharedSession).outbox.map((op) => op.id),
        ids,
      );
      await h.shared.deleteGroupIdentity(h.shared.shareUrl);
      assert.equal(h.shared.session, null);
      assert.equal(h.state.get('convexSession'), null);
      assert.equal((await h.reload()).session, null);
      await assert.rejects(() => h.queue.get(h.host.token, h.host));
      assert.deepEqual((await h.queue.get(other.token, other)).items, []);
      const records = await h.t.run((ctx) => ctx.db.query('operations').collect());
      assert.equal(
        records.some((record) => ids.includes(record.key)),
        false,
      );
    } finally {
      h.shared.setActive(false);
      h.close();
    }
  });
}

test('shared plan remove: a peer counter cannot resurrect a removed stop or apply to a replacement', async () => {
  const h = await mount();
  try {
    h.store.getState().remove('a');
    await h.shared.flushForRestart();
    await h.queue.apply(
      h.host.token,
      [{ id: 'peer-drink', type: 'drink', itemId: 'a', memberId: h.friend.memberId, delta: 1 }],
      h.friend,
    );
    await drain(h);
    assert.deepEqual(await order(h), ['b', 'c']);
    await h.queue.apply(
      h.host.token,
      [
        {
          id: 'late-peer-drink',
          type: 'drink',
          itemId: 'a',
          memberId: h.friend.memberId,
          delta: 1,
        },
      ],
      h.friend,
    );
    assert.deepEqual(await order(h), ['b', 'c']);
    const replacement = row('replacement', 3);
    replacement.venueId = 'a';
    h.shared.add(replacement);
    await h.shared.flushForRestart();
    await drain(h);
    assert.deepEqual(
      (await h.snapshot()).items.find((item) => item.id === replacement.id)!.beerCounts ?? {},
      {},
    );
  } finally {
    h.shared.setActive(false);
    h.close();
  }
});

for (const fault of [
  'before request',
  'mutation response',
  'snapshot query',
  'local save',
] as const) {
  test(`discard rejected changes: ${fault} preserves unrelated edits and restart retries only accepted work`, async () => {
    const h = await mount();
    try {
      h.shared.operation({ type: 'patch', itemId: 'a', patch: { note: 'x'.repeat(2001) } });
      h.shared.countBeer('b', 1);
      await h.shared.flushForRestart();
      h.shared.setActive(true);
      await h.shared.sync();
      h.shared.setActive(false);
      assert.equal(h.shared.rejectedChanges, 1);
      const rejected = h.shared.session!.rejectedOperationIds![0];
      const remaining = h.shared.session!.outbox.find((op) => op.id !== rejected)!;
      if (fault === 'local save') {
        h.failSave(1);
        await assert.rejects(() => h.shared.discardRejectedChanges(), /session save failure/);
      } else {
        h.arm(fault);
        h.shared.setActive(true);
        await h.shared.discardRejectedChanges();
        h.shared.setActive(false);
      }
      const restored = await h.reload();
      if (restored.rejectedChanges) await restored.discardRejectedChanges();
      await drain(h, restored);
      assert.equal(restored.rejectedChanges, 0);
      const current = await h.snapshot();
      assert.equal(current.items.find((item) => item.id === 'a')!.note, '');
      assert.equal(current.items.find((item) => item.id === 'b')!.beerCounts?.[h.host.memberId], 1);
      const operations = await h.t.run((ctx) => ctx.db.query('operations').collect());
      assert.equal(operations.filter((op) => op.key === remaining.id).length, 1);
      assert.equal(
        operations.some((op) => op.key === rejected),
        false,
      );
      assert.equal((h.state.get('convexSession') as SharedSession).outbox.length, 0);
      await restored.leave();
      assert.equal(restored.session, null);
    } finally {
      h.shared.setActive(false);
      h.close();
    }
  });
}

test('discard rejected changes: a pending unrelated edit blocks identity cutover and deletion cancels its durable retry', async () => {
  const h = await mount();
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started!: () => void;
  const saving = new Promise<void>((resolve) => {
    started = resolve;
  });
  try {
    h.shared.operation({ type: 'patch', itemId: 'a', patch: { note: 'x'.repeat(2001) } });
    h.shared.countBeer('b', 1);
    await h.shared.flushForRestart();
    h.shared.setActive(true);
    await h.shared.sync();
    h.shared.setActive(false);
    assert.equal(h.shared.rejectedChanges, 1);
    const previous = h.shared.session!;
    const other = await h.queue.create('Other');
    h.holdSaves(async () => {
      started();
      await held;
    });
    const discarding = h.shared.discardRejectedChanges();
    await saving;
    const joining = h.shared.join(inviteUrl(SHARED_BASE_URL, other.token));
    release();
    await discarding;
    await assert.rejects(() => joining, /pending changes/);
    h.holdSaves(undefined);
    assert.equal(h.shared.session, previous);
    assert.equal(h.shared.pending, 1);
    assert.equal(h.shared.rejectedChanges, 0);
    await h.shared.deleteGroupIdentity(h.shared.shareUrl);
    assert.equal((await h.reload()).session, null);
    assert.deepEqual((await h.queue.get(other.token, other)).items, []);
    assert.equal(
      (await h.queue.get(h.host.token, h.friend)).items.find((item) => item.id === 'b')
        ?.beerCounts?.[h.host.memberId],
      undefined,
    );
  } finally {
    release();
    h.holdSaves(undefined);
    h.shared.setActive(false);
    h.close();
  }
});
