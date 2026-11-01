import test from 'node:test';
import assert from 'node:assert/strict';
import { lifecycleHarness } from './lifecycle-boundary-fixture';
import type { SharedItem } from '../src/lib/shared-protocol';

const item = (id: string, rank: number): SharedItem => ({
  id,
  venueId: id,
  venue: id,
  kind: 'bar',
  beer: '',
  price: 0,
  ml: 0,
  done: false,
  note: '',
  condition: '',
  addedAt: '2026-10-29',
  rank,
});
async function journeyHarness() {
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
    await queue.presence(
      host.token,
      { scope: 'journey', action: 'travel', venueId: 'other', etaMinutes: 15 },
      host,
    );
  });
}
for (const action of ['travel', 'arrive', 'cancel'] as const) {
  test(`uncommitted journey ${action}: reload and retry cannot overwrite a peer's newer destination`, async () => {
    const h = await journeyHarness();
    try {
      h.arm('before request');
      await assert.rejects(() =>
        h.shared.journey(action, action === 'cancel' ? undefined : 'other', 15),
      );
      await h.queue.presence(
        h.host.token,
        { scope: 'journey', action: 'travel', venueId: 'bar', etaMinutes: 10 },
        h.friend,
      );
      const expected = (await h.snapshot()).metadata.travel;
      const restored = await h.reload();
      await assert.rejects(() => restored.retryOnlineActions(), /state changed/);
      assert.deepEqual((await h.snapshot()).metadata.travel, expected);
      assert.equal(restored.pendingOnlineActions, 0);
      assert.deepEqual(restored.session!.snapshot.metadata!.travel, expected);
      // The rejection refreshes state; a subsequent new user action can proceed.
      await restored.journey('cancel');
      assert.equal((await h.snapshot()).metadata.travel, undefined);
    } finally {
      h.close();
    }
  });
}
for (const venueId of ['other', null] as const) {
  test(`uncommitted current-bar ${venueId ?? 'clear'} cannot replace a newer shared journey after reload`, async () => {
    const h = await journeyHarness();
    try {
      h.arm('before request');
      await assert.rejects(() => h.shared.setCurrentBar(venueId));
      await h.queue.presence(
        h.host.token,
        { scope: 'journey', action: 'travel', venueId: 'bar', etaMinutes: 10 },
        h.friend,
      );
      const expected = await h.snapshot();
      await assert.rejects(() => h.reload().then((s) => s.retryOnlineActions()), /state changed/);
      const current = await h.snapshot();
      assert.equal(current.metadata.currentVenueId, expected.metadata.currentVenueId);
      assert.deepEqual(current.metadata.travel, expected.metadata.travel);
    } finally {
      h.close();
    }
  });
}

test('an uncommitted journey cannot clear a newer personal check-in on retry', async () => {
  const h = await journeyHarness();
  try {
    h.arm('before request');
    await assert.rejects(() => h.shared.journey('travel', 'other', 15));
    await h.shared.checkIn('bar');
    await assert.rejects(() => h.shared.retryOnlineActions(), /state changed/);
    const me = (await h.snapshot()).metadata.members.find((m) => m.id === h.host.memberId)!;
    assert.equal(me.checkedInVenueId, 'bar');
    assert.equal(me.travel, undefined);
  } finally {
    h.close();
  }
});

test('an uncommitted arrival cannot overwrite a later manual completion of a touched stop', async () => {
  const h = await journeyHarness();
  try {
    h.arm('before request');
    await assert.rejects(() => h.shared.journey('arrive', 'other'));
    await h.queue.apply(
      h.host.token,
      [{ id: 'peer-completed-stop', type: 'patch', itemId: 'other', patch: { done: true } }],
      h.friend,
    );
    await assert.rejects(() => h.reload().then((s) => s.retryOnlineActions()), /state changed/);
    const current = await h.snapshot();
    assert.equal(current.metadata.currentVenueId, 'bar');
    assert.equal(current.items.find((entry) => entry.id === 'other')!.done, true);
  } finally {
    h.close();
  }
});

test('unrelated peer notes and counts do not invalidate an uncommitted arrival', async () => {
  const h = await journeyHarness();
  try {
    h.arm('before request');
    await assert.rejects(() => h.shared.journey('arrive', 'other'));
    await h.queue.apply(
      h.host.token,
      [
        { id: 'peer-note', type: 'patch', itemId: 'bar', patch: { note: 'Keep this note' } },
        { id: 'peer-count', type: 'drink', itemId: 'bar', memberId: h.friend.memberId, delta: 1 },
      ],
      h.friend,
    );
    await (await h.reload()).retryOnlineActions();
    const current = await h.snapshot();
    assert.equal(current.metadata.currentVenueId, 'other');
    assert.equal(current.items.find((entry) => entry.id === 'bar')!.note, 'Keep this note');
    assert.equal(
      current.items.find((entry) => entry.id === 'bar')!.beerCounts?.[h.friend.memberId],
      1,
    );
  } finally {
    h.close();
  }
});

test('a newer own vote supersedes an older uncommitted choice across reload and a stale controller retry', async () => {
  const h = await lifecycleHarness(async ({ queue }, host) => {
    await queue.ratings(host.token, { action: 'start', venueId: 'bar', venueName: 'Bar' }, host);
  });
  try {
    const roundId = h.shared.session!.snapshot.metadata!.rounds[0].id;
    h.arm('before request');
    await assert.rejects(() => h.shared.voteRating(roundId, 4));
    const newer = await h.reload();
    await newer.voteRating(roundId, 5);
    assert.equal((await h.reload()).pendingOnlineActions, 0);
    await assert.rejects(() => h.shared.retryOnlineActions(), /state changed/);
    assert.equal((await h.snapshot()).metadata.rounds[0].myScore, 5);
    assert.equal((await h.snapshot()).metadata.rounds[0].status, 'voting');
  } finally {
    h.close();
  }
});

for (const committed of [false, true]) {
  test(`${committed ? 'committed' : 'uncommitted'} payment intent cannot pay in a fresh rotation after a reset to version zero`, async () => {
    let removedToken = '';
    const h = await lifecycleHarness(async ({ queue }, host) => {
      const removed = await queue.member(host.token, { name: 'Third' });
      removedToken = removed.memberToken;
      await queue.paymentRounds(host.token, { action: 'start' }, host);
    });
    try {
      const original = (await h.snapshot()).metadata.paymentRounds!;
      h.arm(committed ? 'mutation response' : 'before request');
      await assert.rejects(() => h.shared.paymentRound('paid'));
      await h.queue.deleteMembership(h.host.token, { memberToken: removedToken });
      await h.queue.paymentRounds(h.host.token, { action: 'start' }, h.host);
      const fresh = (await h.snapshot()).metadata.paymentRounds!;
      assert.equal(fresh.version, 0);
      assert.notEqual(fresh.generation, original.generation);
      const restored = await h.reload();
      if (committed) await restored.retryOnlineActions();
      else await assert.rejects(() => restored.retryOnlineActions(), /round order changed/);
      const after = (await h.snapshot()).metadata.paymentRounds!;
      assert.equal(after.generation, fresh.generation);
      assert.equal(after.version, 0);
      assert.deepEqual(after.counts, {});
      assert.equal(restored.pendingOnlineActions, 0);
    } finally {
      h.close();
    }
  });
}

test('a cached legacy payment projection refreshes explicitly before a new-generation payment can proceed', async () => {
  const h = await lifecycleHarness(async ({ queue }, host) => {
    await queue.paymentRounds(host.token, { action: 'start' }, host);
  });
  try {
    delete h.shared.session!.snapshot.metadata!.paymentRounds!.generation;
    await assert.rejects(() => h.shared.paymentRound('paid'), /round order changed/);
    assert.ok(h.shared.session!.snapshot.metadata!.paymentRounds!.generation);
    await h.shared.paymentRound('paid');
    assert.equal((await h.snapshot()).metadata.paymentRounds!.version, 1);
  } finally {
    h.close();
  }
});

test('an uncommitted legacy vote journal without relevant-state guard refreshes and clears instead of guessing', async () => {
  const h = await lifecycleHarness(async ({ queue }, host) => {
    await queue.ratings(host.token, { action: 'start', venueId: 'bar', venueName: 'Bar' }, host);
    const roundId = (await queue.get(host.token, host)).metadata.rounds[0].id;
    return {
      onlineActions: [
        {
          id: 'action-legacy-uncommitted-vote',
          method: 'ratings',
          key: 'legacy-vote',
          input: { action: 'vote', roundId, score: 4 },
        },
      ],
    };
  });
  try {
    await assert.rejects(() => h.shared.retryOnlineActions(), /state changed/);
    assert.equal((await h.snapshot()).metadata.rounds[0].myScore, undefined);
    assert.equal(h.shared.pendingOnlineActions, 0);
    await h.shared.voteRating(h.shared.session!.snapshot.metadata!.rounds[0].id, 5);
    assert.equal((await h.snapshot()).metadata.rounds[0].myScore, 5);
  } finally {
    h.close();
  }
});

test('vote revisions reject a stale uncommitted choice after own score changes four to five to four', async () => {
  const h = await lifecycleHarness(async ({ queue }, host) => {
    await queue.ratings(host.token, { action: 'start', venueId: 'bar', venueName: 'Bar' }, host);
    const roundId = (await queue.get(host.token, host)).metadata.rounds[0].id;
    await queue.ratings(host.token, { action: 'vote', roundId, score: 4 }, host);
  });
  try {
    const roundId = h.shared.session!.snapshot.metadata!.rounds[0].id;
    h.arm('before request');
    await assert.rejects(() => h.shared.voteRating(roundId, 3));
    // A newer tab/actor supersedes this intention, including returning to the
    // same score and reaffirming it, while this controller retains the old ID.
    await h.queue.ratings(h.host.token, { action: 'vote', roundId, score: 5 }, h.host);
    await h.queue.ratings(h.host.token, { action: 'vote', roundId, score: 4 }, h.host);
    await h.queue.ratings(h.host.token, { action: 'vote', roundId, score: 4 }, h.host);
    const expected = (await h.snapshot()).metadata.rounds[0];
    assert.equal(expected.myScore, 4);
    assert.equal(expected.myScoreVersion, 4);
    await assert.rejects(() => h.reload().then((s) => s.retryOnlineActions()), /state changed/);
    const after = (await h.snapshot()).metadata.rounds[0];
    assert.equal(after.myScore, 4);
    assert.equal(after.myScoreVersion, expected.myScoreVersion);
    // Each member sees only their own vote version; viewer projections get none.
    const peer = (await h.queue.get(h.host.token, h.friend)).metadata.rounds[0];
    assert.equal(peer.myScoreVersion, 0);
    assert.ok(!JSON.stringify(peer).includes('scoreVersions'));
  } finally {
    h.close();
  }
});

for (const change of ['done round trip', 'stop remove and re-add'] as const) {
  test(`arrival progress revisions reject an uncommitted arrival after ${change} repeats a progress value or stop ID`, async () => {
    const h = await journeyHarness();
    try {
      h.arm('before request');
      await assert.rejects(() => h.shared.journey('arrive', 'other'));
      if (change === 'done round trip') {
        await h.queue.apply(
          h.host.token,
          [{ id: 'mark-done', type: 'patch', itemId: 'other', patch: { done: true } }],
          h.friend,
        );
        await h.queue.apply(
          h.host.token,
          [{ id: 'mark-undone', type: 'patch', itemId: 'other', patch: { done: false } }],
          h.friend,
        );
      } else {
        await h.queue.apply(
          h.host.token,
          [{ id: 'remove-other', type: 'remove', itemId: 'other' }],
          h.friend,
        );
        // A stale add cannot revive a tombstone, but the new accepted stop-set
        // intention must still invalidate the old arrival even if IDs repeat.
        await h.queue.apply(
          h.host.token,
          [{ id: 'readd-other', type: 'add', itemId: 'other', item: item('other', 1) }],
          h.friend,
        );
      }
      const before = await h.snapshot();
      await assert.rejects(() => h.reload().then((s) => s.retryOnlineActions()), /state changed/);
      const after = await h.snapshot();
      assert.equal(after.metadata.currentVenueId, 'bar');
      assert.deepEqual(after.items, before.items);
      assert.equal(after.metadata.planProgressVersion, before.metadata.planProgressVersion);
    } finally {
      h.close();
    }
  });
}
