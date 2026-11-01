import test from 'node:test';
import assert from 'node:assert/strict';
import { lifecycleHarness } from './lifecycle-boundary-fixture';
import type { SharedItem } from '../src/lib/shared-protocol';

const item = (id: string, rank: number): SharedItem => ({
  id,
  venueId: id,
  venue: id === 'bar' ? 'Bar' : 'Other',
  beer: 'Lager',
  price: 59,
  ml: 500,
  condition: '',
  note: '',
  done: false,
  rank,
  addedAt: '2026-10-29',
});
async function journeyHarness(action: 'travel' | 'arrive' | 'cancel') {
  return lifecycleHarness(async ({ queue }, host) => {
    await queue.apply(
      host.token,
      [
        { id: 'seed-bar', type: 'add', itemId: 'bar', item: item('bar', 0) },
        { id: 'seed-other', type: 'add', itemId: 'other', item: item('other', 1) },
      ],
      host,
    );
    await queue.presence(host.token, { venueId: 'bar' }, host);
    if (action !== 'travel')
      await queue.presence(
        host.token,
        { scope: 'journey', action: 'travel', venueId: 'other', etaMinutes: 15 },
        host,
      );
  });
}
for (const action of ['travel', 'arrive', 'cancel'] as const) {
  for (const fault of [
    'before request',
    'mutation response',
    'snapshot query',
    'local save',
  ] as const) {
    test(`group journey ${action}: ${fault} permits one retry and restores coherent pub state`, async () => {
      const h = await journeyHarness(action);
      const run = () => h.shared.journey(action, action === 'cancel' ? undefined : 'other', 15);
      try {
        if (fault === 'local save') h.failSave(1);
        else h.arm(fault);
        await assert.rejects(run);
        await run();
        const current = await h.snapshot();
        assert.equal(current.metadata.currentVenueId, action === 'arrive' ? 'other' : 'bar');
        assert.equal(current.metadata.travel?.venueId, action === 'travel' ? 'other' : undefined);
        assert.equal(current.items.find((entry) => entry.id === 'bar')?.done, action === 'arrive');
        const notifications = (await h.queue.get(h.host.token, h.friend)).metadata.notifications;
        assert.equal(
          notifications.filter((n) => n.kind === 'check-in').length,
          action === 'arrive' ? 1 : 0,
        );
        assert.deepEqual((await h.reload()).session!.snapshot, current);
      } finally {
        h.close();
      }
    });
  }
}

test('retrying a lost journey cancellation after reload cannot cancel a newer destination chosen by another member', async () => {
  const h = await journeyHarness('cancel');
  try {
    h.arm('mutation response');
    await assert.rejects(() => h.shared.journey('cancel'));
    await h.queue.presence(
      h.host.token,
      { scope: 'journey', action: 'travel', venueId: 'bar', etaMinutes: 10 },
      h.friend,
    );
    await (await h.reload()).journey('cancel');
    assert.equal((await h.snapshot()).metadata.travel?.venueId, 'bar');
  } finally {
    h.close();
  }
});

test('retrying a lost journey arrival after reload cannot move the group backwards after another member completes the next stop', async () => {
  const h = await journeyHarness('arrive');
  try {
    h.arm('mutation response');
    await assert.rejects(() => h.shared.journey('arrive', 'other'));
    await h.queue.presence(
      h.host.token,
      { scope: 'journey', action: 'travel', venueId: 'bar', etaMinutes: 10 },
      h.friend,
    );
    await h.queue.presence(
      h.host.token,
      { scope: 'journey', action: 'arrive', venueId: 'bar' },
      h.friend,
    );
    await (await h.reload()).journey('arrive', 'other');
    const current = await h.snapshot();
    assert.equal(current.metadata.currentVenueId, 'bar');
    assert.equal(current.items.find((entry) => entry.id === 'bar')?.done, false);
    assert.equal(current.items.find((entry) => entry.id === 'other')?.done, true);
  } finally {
    h.close();
  }
});

test('retrying a lost journey departure after reload preserves a peer’s newer destination instead of overwriting it', async () => {
  const h = await journeyHarness('travel');
  try {
    h.arm('snapshot query');
    await assert.rejects(() => h.shared.journey('travel', 'other', 15));
    await h.queue.presence(
      h.host.token,
      { scope: 'journey', action: 'travel', venueId: 'bar', etaMinutes: 10 },
      h.friend,
    );
    const expected = (await h.snapshot()).metadata.travel;
    const restored = await h.reload();
    await restored.journey('travel', 'other', 15);
    assert.deepEqual((await h.snapshot()).metadata.travel, expected);
    assert.equal(restored.pendingOnlineActions, 0);
    assert.equal(restored.session!.snapshot.metadata!.travel?.venueId, 'bar');
  } finally {
    h.close();
  }
});
