import test from 'node:test';
import assert from 'node:assert/strict';
import {
  lifecycleHarness,
  lifecyclePushToken,
  lifecycleNextPushToken,
} from './lifecycle-boundary-fixture';
import {
  inviteUrl,
  SHARED_BASE_URL,
  type ContentReport,
  type SharedItem,
} from '../src/lib/shared-protocol';
import type { SharedQueueSync } from '../src/lib/shared-queue';
import { routeFixture } from './route-fixture';
import { api } from '../convex/_generated/api';
import { invitationActionState } from '../src/lib/online-action';

const hostCredentials = (h: Harness) => ({
  token: h.host.token,
  memberToken: h.host.memberToken,
  adminToken: h.host.adminToken,
});
const friendCredentials = (h: Harness) => ({
  token: h.host.token,
  memberToken: h.friend.memberToken,
});

const item: SharedItem = {
  id: 'bar-item',
  venueId: 'bar',
  venue: 'Bar',
  beer: 'Lager',
  price: 59,
  ml: 500,
  condition: '',
  note: '',
  done: false,
  rank: 0,
  addedAt: '2026-10-30',
};
type Harness = Awaited<ReturnType<typeof lifecycleHarness>>;
type Scenario = {
  id: string;
  action: string;
  run: (shared: SharedQueueSync, h: Harness) => Promise<unknown>;
  check: (h: Harness) => Promise<void>;
};
async function prepared(id = '') {
  return lifecycleHarness(async ({ queue }, host, friend) => {
    await queue.apply(
      host.token,
      [
        { id: 'seed-item', type: 'add', itemId: item.id, item },
        {
          id: 'seed-other',
          type: 'add',
          itemId: 'other-item',
          item: { ...item, id: 'other-item', venueId: 'other', venue: 'Other', rank: 1 },
        },
      ],
      host,
    );
    await queue.routes(
      host.token,
      { action: 'save', id: 'saved-walk', name: 'Walk', plan: routeFixture() },
      host,
    );
    await queue.presence(host.token, { scope: 'group', venueId: 'bar' }, host);
    await queue.presence(host.token, { scope: 'travel', venueId: 'other', etaMinutes: 15 }, host);
    await queue.presence(host.token, { scope: 'member', venueId: 'bar' }, host);
    await queue.presence(host.token, { scope: 'member', venueId: 'bar' }, friend);
    await queue.ratings(host.token, { action: 'start', venueId: 'bar', venueName: 'Bar' }, host);
    if (id !== 'payment-start') await queue.paymentRounds(host.token, { action: 'start' }, host);
    if (id === 'member-travel-cancel')
      await queue.presence(host.token, { scope: 'travel', venueId: 'other', etaMinutes: 15 }, host);
    if (id === 'member-unblock')
      await queue.safety(host.token, { action: 'block', memberId: friend.memberId }, host);
    if (id === 'payment-undo')
      await queue.paymentRounds(
        host.token,
        { action: 'paid', id: 'seed-payment', expectedVersion: 0 },
        host,
      );
    if (id === 'journey-arrive' || id === 'journey-cancel')
      await queue.presence(
        host.token,
        { scope: 'journey', action: 'travel', venueId: 'other', etaMinutes: 15 },
        host,
      );
    if (id === 'push-unsubscribe' || id === 'push-replace') {
      await queue.notifications(
        host.token,
        { action: 'subscribe', pushToken: lifecyclePushToken },
        host,
      );
      return { pushToken: lifecyclePushToken };
    }
  });
}
const report = (target: ContentReport['target'], h: Harness): ContentReport => ({
  target,
  targetId:
    target === 'group'
      ? ''
      : target === 'member'
        ? h.friend.memberId
        : target === 'route'
          ? 'saved-walk'
          : item.id,
  reason: 'spam',
  details: 'Review this content',
});
const variants: Scenario[] = [
  {
    id: 'current-bar-clear',
    action: 'group.currentBar.clear',
    run: (s) => s.setCurrentBar(null),
    check: async (h) => assert.equal((await h.snapshot()).metadata.currentVenueId, undefined),
  },
  {
    id: 'member-check-out',
    action: 'group.member.checkOut',
    run: (s) => s.checkIn(null),
    check: async (h) =>
      assert.equal(
        (await h.snapshot()).metadata.members.find((m) => m.id === h.host.memberId)!
          .checkedInVenueId,
        undefined,
      ),
  },
  {
    id: 'come-here',
    action: 'group.comeHere',
    run: (s) => s.comeHere(),
    check: async (h) =>
      assert.equal(
        (await h.queue.get(h.host.token, h.friend)).metadata.notifications.filter(
          (n) => n.kind === 'come-here',
        ).length,
        1,
      ),
  },

  {
    id: 'payment-paid',
    action: 'group.payments.paid',
    run: (s) => s.paymentRound('paid'),
    check: async (h) => assert.equal((await h.snapshot()).metadata.paymentRounds!.version, 1),
  },
  {
    id: 'payment-undo',
    action: 'group.payments.undo',
    run: (s) => s.paymentRound('undo'),
    check: async (h) => {
      assert.equal((await h.snapshot()).metadata.paymentRounds!.version, 2);
      assert.equal((await h.snapshot()).metadata.paymentRounds!.lastPayment, undefined);
    },
  },
  {
    id: 'rating-start',
    action: 'group.ratings.start',
    run: (s) => s.startRatingRound('other', 'Other'),
    check: async (h) =>
      assert.equal(
        (await h.snapshot()).metadata.rounds.filter((r) => r.venueId === 'other').length,
        1,
      ),
  },
  {
    id: 'rating-vote',
    action: 'group.ratings.vote',
    run: (s) => s.voteRating(s.session!.snapshot.metadata!.rounds[0].id, 4),
    check: async (h) => assert.equal((await h.snapshot()).metadata.rounds[0].myScore, 4),
  },
  ...(['group', 'member', 'route', 'item'] as const).map((target): Scenario => ({
    id: 'report-' + target,
    action: 'group.report.' + target,
    run: (s, h) => s.reportContent(report(target, h)),
    check: async (h) => {
      const records = await h.t.run((ctx) => ctx.db.query('contentReports').collect());
      assert.equal(records.length, 1);
      assert.equal(records[0].target, target);
      assert.equal(records[0].targetId, report(target, h).targetId);
    },
  })),
];

for (const scenario of variants) {
  for (const fault of [
    'before request',
    'mutation response',
    'snapshot query',
    'local save',
  ] as const) {
    if (scenario.id.startsWith('report-') && fault === 'snapshot query') continue;
    test(`closure ${scenario.id}: ${fault} preserves one effect through reload and explicit retry`, async () => {
      const h = await prepared(scenario.id);
      try {
        const before = await h.snapshot();
        if (fault === 'local save') h.failSave(1);
        else h.arm(fault);
        await assert.rejects(() => scenario.run(h.shared, h));
        if (fault === 'before request') assert.deepEqual(await h.snapshot(), before);
        const restored = await h.reload();
        await scenario.run(restored, h);
        await scenario.check(h);
        const again = await h.reload();
        assert.deepEqual(again.session!.snapshot, await h.snapshot());
        assert.equal(again.pendingOnlineActions, 0);
      } finally {
        h.close();
      }
    });
  }
}

const identities: Scenario[] = [
  ...variants,
  {
    id: 'current-bar-set',
    action: 'group.currentBar.set',
    run: (s) => s.setCurrentBar('other'),
    check: async (h) => assert.equal((await h.snapshot()).metadata.currentVenueId, 'other'),
  },
  {
    id: 'member-check-in',
    action: 'group.member.checkIn',
    run: (s) => s.checkIn('other'),
    check: async (h) =>
      assert.equal(
        (await h.snapshot()).metadata.members.find((m) => m.id === h.host.memberId)!
          .checkedInVenueId,
        'other',
      ),
  },
  {
    id: 'member-travel',
    action: 'group.member.travel',
    run: (s) => s.onMyWay('other', 10),
    check: async (h) =>
      assert.equal(
        (await h.snapshot()).metadata.members.find((m) => m.id === h.host.memberId)!.travel
          ?.venueId,
        'other',
      ),
  },
  {
    id: 'member-travel-cancel',
    action: 'group.member.cancelTravel',
    run: (s) => s.onMyWay(null),
    check: async (h) =>
      assert.equal(
        (await h.snapshot()).metadata.members.find((m) => m.id === h.host.memberId)!.travel,
        undefined,
      ),
  },
  {
    id: 'notifications-read',
    action: 'group.notifications.read',
    run: (s) => s.readNotifications(1),
    check: async (h) => assert.equal((await h.snapshot()).metadata.notificationsReadRevision, 1),
  },
  {
    id: 'payment-start',
    action: 'group.payments.start',
    run: (s) => s.paymentRound('start'),
    check: async (h) => assert.equal((await h.snapshot()).metadata.paymentRounds!.order.length, 2),
  },
  {
    id: 'rating-reveal',
    action: 'group.ratings.reveal',
    run: (s) => s.revealRatingRound(s.session!.snapshot.metadata!.rounds[0].id),
    check: async (h) => assert.equal((await h.snapshot()).metadata.rounds[0].status, 'revealed'),
  },
  {
    id: 'member-block',
    action: 'group.safety.block',
    run: (s, h) => s.memberSafety('block', h.friend.memberId),
    check: async (h) =>
      assert.deepEqual((await h.snapshot()).metadata.blockedMemberIds, [h.friend.memberId]),
  },
  {
    id: 'member-unblock',
    action: 'group.safety.unblock',
    run: (s, h) => s.memberSafety('unblock', h.friend.memberId),
    check: async (h) => assert.deepEqual((await h.snapshot()).metadata.blockedMemberIds, []),
  },
  {
    id: 'member-remove',
    action: 'group.member.remove',
    run: (s, h) => s.memberSafety('remove-member', h.friend.memberId),
    check: async (h) =>
      assert.equal(
        (await h.snapshot()).metadata.members.some((m) => m.id === h.friend.memberId),
        false,
      ),
  },
  {
    id: 'route-remove',
    action: 'group.routes.remove',
    run: (s) => s.removeRoute('saved-walk'),
    check: async (h) => assert.equal((await h.snapshot()).metadata.routes.length, 0),
  },
  {
    id: 'member-rename',
    action: 'group.member.rename',
    run: (s) => s.renameMember('Renamed'),
    check: async (h) =>
      assert.equal(
        (await h.snapshot()).metadata.members.find((m) => m.id === h.host.memberId)!.name,
        'Renamed',
      ),
  },
  {
    id: 'push-subscribe',
    action: 'group.push.subscribe',
    run: (s) => s.enablePush(lifecyclePushToken, 'en'),
    check: async (h) =>
      assert.equal((await h.t.run((ctx) => ctx.db.query('pushSubscriptions').collect())).length, 1),
  },
  {
    id: 'push-replace',
    action: 'group.push.replaceToken',
    run: (s) => s.enablePush(lifecycleNextPushToken, 'en'),
    check: async (h) =>
      assert.deepEqual(
        (await h.t.run((ctx) => ctx.db.query('pushSubscriptions').collect())).map((s) => s.token),
        [lifecycleNextPushToken],
      ),
  },
  {
    id: 'push-consent',
    action: 'group.push.consent',
    run: (s) => s.disablePush(),
    check: async (h) => assert.equal((await h.snapshot()).metadata.myPushConsent?.enabled, false),
  },
  {
    id: 'view-link',
    action: 'group.viewLink.create',
    run: (s) => s.createViewLink(),
    check: async (h) => {
      const token = await h.queue.viewShare(h.host.token, h.host);
      assert.equal((await h.queue.get(token.viewToken)).access, 'view');
    },
  },
  ...(['travel', 'arrive', 'cancel'] as const).map((action): Scenario => ({
    id: 'journey-' + action,
    action: 'group.journey.' + action,
    run: (s) => s.journey(action, action === 'cancel' ? undefined : 'other', 15),
    check: async (h) => {
      const m = (await h.snapshot()).metadata;
      assert.equal(m.currentVenueId, action === 'arrive' ? 'other' : 'bar');
      assert.equal(m.travel?.venueId, action === 'travel' ? 'other' : undefined);
    },
  })),
  {
    id: 'online-retry',
    action: 'group.onlineActions.retry',
    run: async (s, h) => {
      h.arm('before request');
      await assert.rejects(() => s.setCurrentBar('other'));
      await s.retryOnlineActions();
    },
    check: async (h) => assert.equal((await h.snapshot()).metadata.currentVenueId, 'other'),
  },
  {
    id: 'push-unsubscribe',
    action: 'group.push.unsubscribe',
    run: (s) => s.disablePush(),
    check: async (h) =>
      assert.equal((await h.t.run((ctx) => ctx.db.query('pushSubscriptions').collect())).length, 0),
  },
];

for (const scenario of identities) {
  for (const transition of ['switch', 'delete'] as const) {
    test(`closure ${scenario.id}: ${transition} during committed response cannot publish the old group afterward`, async () => {
      const h = await prepared(scenario.id);
      const other = await h.queue.create('Other host');
      let entered!: () => void, release!: () => void;
      const held = new Promise<void>((resolve) => {
        entered = resolve;
      });
      const resume = new Promise<void>((resolve) => {
        release = resolve;
      });
      h.holdMutations(async () => {
        h.holdMutations(undefined);
        entered();
        await resume;
      });
      const observed = scenario.run(h.shared, h).then(
        () => 'resolved',
        (error: Error) => error.message,
      );
      try {
        await Promise.race([
          held,
          observed.then((result) => {
            throw new Error('Action ended before its held commit: ' + result);
          }),
        ]);
        const changing =
          transition === 'switch'
            ? h.shared.join(inviteUrl(SHARED_BASE_URL, other.token), 'Other guest')
            : h.shared.deleteGroupIdentity(h.shared.shareUrl);
        release();
        await Promise.all([observed, changing]);
        const restored = await h.reload();
        if (transition === 'switch') {
          assert.equal(h.shared.session!.token, other.token);
          assert.equal(restored.session!.token, other.token);
          const current = await h.queue.get(other.token, restored.session!);
          assert.deepEqual(restored.session!.snapshot, current);
          assert.equal(current.metadata.currentVenueId, undefined);
          assert.deepEqual(current.items, []);
          assert.equal(
            current.metadata.members.some((m) => m.id === h.host.memberId),
            false,
          );
          await scenario.check(h);
        } else {
          assert.equal(h.shared.session, null);
          assert.equal(restored.session, null);
          await assert.rejects(() => h.queue.get(h.host.token, h.host), { status: 403 });
          const records = await h.t.run((ctx) => ctx.db.query('operations').collect());
          assert.equal(
            records.some((r) => r.memberId === h.host.memberId),
            false,
          );
          assert.equal(
            h.shared.savedGroups.some((s) => s.invite.includes(h.host.token)),
            false,
          );
          assert.deepEqual(await h.t.run((ctx) => ctx.db.query('pushSubscriptions').collect()), []);
        }
      } finally {
        release();
        h.close();
      }
    });
  }
}

test('closure come-here: stale never-committed invitation is rejected after the member moves and reloads', async () => {
  const h = await prepared();
  try {
    h.arm('before request');
    await assert.rejects(() => h.shared.comeHere());
    await h.queue.presence(h.host.token, { scope: 'member', venueId: 'other' }, h.host);
    const restored = await h.reload();
    await assert.rejects(() => restored.retryOnlineActions(), /state changed/);
    assert.equal(restored.pendingOnlineActions, 0);
    assert.equal(
      (await h.queue.get(h.host.token, h.friend)).metadata.notifications.some(
        (n) => n.kind === 'come-here',
      ),
      false,
    );
    assert.equal(
      restored.session!.snapshot.metadata!.members.find((m) => m.id === h.host.memberId)!
        .checkedInVenueId,
      'other',
    );
  } finally {
    h.close();
  }
});

test('closure rating-start: a lost committed start recovers its original round after peers finish it and a later explicit start can create the next round', async () => {
  const h = await lifecycleHarness();
  try {
    h.arm('mutation response');
    await assert.rejects(() => h.shared.startRatingRound('bar', 'Bar'));
    const originalIntent = structuredClone(h.shared.session!.onlineActions![0]);
    const original = (await h.snapshot()).metadata.rounds[0];
    await h.queue.ratings(h.host.token, { action: 'vote', roundId: original.id, score: 4 }, h.host);
    await h.queue.ratings(
      h.host.token,
      { action: 'vote', roundId: original.id, score: 5 },
      h.friend,
    );
    const restored = await h.reload();
    assert.equal(restored.pendingOnlineActions, 1);
    await restored.startRatingRound('bar', 'Bar');
    const recovered = await h.snapshot();
    assert.equal(recovered.metadata.rounds.length, 1);
    assert.equal(recovered.metadata.currentRoundId, original.id);
    assert.equal(recovered.metadata.rounds[0].status, 'revealed');
    assert.equal(recovered.metadata.rounds[0].myScore, 4);
    assert.equal(
      recovered.metadata.rounds[0].ratings!.find((vote) => vote.memberId === h.friend.memberId)!
        .score,
      5,
    );
    assert.equal(restored.pendingOnlineActions, 0);
    const receipts = await h.t.run((ctx) => ctx.db.query('operations').collect());
    assert.equal(receipts.filter((receipt) => receipt.key === originalIntent.id).length, 1);
    await restored.startRatingRound('bar', 'Bar');
    const next = await h.snapshot();
    assert.equal(next.metadata.rounds.length, 2);
    assert.notEqual(next.metadata.currentRoundId, original.id);
    assert.equal(
      next.metadata.rounds.find((round) => round.id === original.id)!.status,
      'revealed',
    );
    assert.equal(restored.pendingOnlineActions, 0);
  } finally {
    h.close();
  }
});

test('closure rating-start: an uncommitted stale start cannot create another round after another copy already finished the venue', async () => {
  const h = await lifecycleHarness();
  try {
    h.arm('before request');
    await assert.rejects(() => h.shared.startRatingRound('bar', 'Bar'));
    await h.queue.ratings(
      h.host.token,
      { action: 'start', venueId: 'bar', venueName: 'Bar' },
      h.host,
    );
    const original = (await h.snapshot()).metadata.rounds[0];
    await h.queue.ratings(h.host.token, { action: 'vote', roundId: original.id, score: 4 }, h.host);
    await h.queue.ratings(
      h.host.token,
      { action: 'vote', roundId: original.id, score: 5 },
      h.friend,
    );
    const restored = await h.reload();
    await assert.rejects(() => restored.retryOnlineActions(), /state changed/);
    const current = await h.snapshot();
    assert.equal(current.metadata.rounds.length, 1);
    assert.equal(current.metadata.currentRoundId, original.id);
    assert.equal(current.metadata.rounds[0].status, 'revealed');
    assert.equal(restored.pendingOnlineActions, 0);
    assert.equal(restored.session!.snapshot.metadata!.rounds[0].status, 'revealed');
  } finally {
    h.close();
  }
});

test('closure come-here: committed invitation recovers its receipt after a newer check-in without inviting twice', async () => {
  const h = await prepared();
  try {
    h.arm('mutation response');
    await assert.rejects(() => h.shared.comeHere());
    const original = h.shared.session!.onlineActions![0];
    await h.queue.presence(h.host.token, { scope: 'member', venueId: 'other' }, h.host);
    const restored = await h.reload();
    await restored.retryOnlineActions();
    const events = (await h.queue.get(h.host.token, h.friend)).metadata.notifications.filter(
      (n) => n.kind === 'come-here',
    );
    assert.equal(events.length, 1);
    assert.equal(events[0].venueId, 'bar');
    assert.equal(restored.pendingOnlineActions, 0);
    await assert.rejects(
      () =>
        h.t.mutation(api.groups.comeHere, {
          ...hostCredentials(h),
          input: { ...original.input, requestId: original.id, expectedState: 'changed' },
        }),
      /already used/,
    );
    await assert.rejects(
      () =>
        h.t.mutation(api.groups.comeHere, {
          ...friendCredentials(h),
          input: { ...original.input, requestId: original.id },
        }),
      /already used/,
    );
  } finally {
    h.close();
  }
});

test('closure member-check-in: concurrent members retain independent presence and recipient notifications', async () => {
  const h = await prepared();
  try {
    await Promise.all([
      h.shared.checkIn('other'),
      h.t.mutation(api.groups.presence, {
        ...friendCredentials(h),
        input: { scope: 'member', venueId: 'bar' },
      }),
    ]);
    const members = (await h.snapshot()).metadata.members;
    assert.equal(members.find((m) => m.id === h.host.memberId)!.checkedInVenueId, 'other');
    assert.equal(members.find((m) => m.id === h.friend.memberId)!.checkedInVenueId, 'bar');
    const peer = await h.queue.get(h.host.token, h.friend);
    assert.equal(
      peer.metadata.notifications.filter(
        (n) => n.memberId === h.host.memberId && n.venueId === 'other',
      ).length,
      1,
    );
  } finally {
    h.close();
  }
});

test('closure come-here: concurrent members and duplicate retries retain one invitation per distinct sender', async () => {
  const h = await prepared();
  try {
    const peerSnapshot = await h.queue.get(h.host.token, h.friend);
    const peer = {
      ...friendCredentials(h),
      input: {
        requestId: 'action-friend-invitation',
        expectedState: invitationActionState(peerSnapshot, h.friend.memberId),
      },
    };
    await Promise.all([
      h.shared.comeHere(),
      h.shared.comeHere(),
      h.t.mutation(api.groups.comeHere, peer),
    ]);
    await h.t.mutation(api.groups.comeHere, peer);
    const records = await h.t.run((ctx) => ctx.db.query('notifications').collect());
    assert.equal(
      records.filter((r) => r.value.kind === 'come-here' && r.value.memberId === h.host.memberId)
        .length,
      1,
    );
    assert.equal(
      records.filter((r) => r.value.kind === 'come-here' && r.value.memberId === h.friend.memberId)
        .length,
      1,
    );
    assert.equal((await h.reload()).pendingOnlineActions, 0);
  } finally {
    h.close();
  }
});

for (const target of ['group', 'member', 'route', 'item'] as const) {
  test(`closure report-${target}: concurrent reporters preserve separate evidence and actor-bound receipts`, async () => {
    const h = await prepared();
    try {
      const input = report(target, h);
      const peer = {
        ...friendCredentials(h),
        input: { ...input, action: 'report', requestId: 'action-peer-report-' + target },
      };
      await Promise.all([h.shared.reportContent(input), h.t.mutation(api.groups.safety, peer)]);
      await h.t.mutation(api.groups.safety, peer);
      const reports = await h.t.run((ctx) => ctx.db.query('contentReports').collect());
      assert.equal(reports.length, 2);
      assert.deepEqual(
        new Set(reports.map((r) => r.reporterId)),
        new Set([h.host.memberId, h.friend.memberId]),
      );
      assert.ok(reports.every((r) => r.target === target && r.targetId === input.targetId));
    } finally {
      h.close();
    }
  });
}

for (const action of ['member-remove', 'route-remove'] as const) {
  test(`closure ${action}: concurrent restored controllers converge without restoring removed records`, async () => {
    const h = await prepared();
    try {
      const second = await h.reload();
      await Promise.all(
        [h.shared, second].map((s) =>
          action === 'member-remove'
            ? s.memberSafety('remove-member', h.friend.memberId)
            : s.removeRoute('saved-walk'),
        ),
      );
      const current = await h.snapshot();
      if (action === 'member-remove') {
        assert.equal(
          current.metadata.members.some((m) => m.id === h.friend.memberId),
          false,
        );
        await assert.rejects(() => h.queue.get(h.host.token, h.friend), { status: 403 });
      } else assert.equal(current.metadata.routes.length, 0);
      assert.deepEqual((await h.reload()).session!.snapshot, current);
    } finally {
      h.close();
    }
  });
}

for (const transition of ['switch', 'delete'] as const) {
  test(`closure flush-for-restart: ${transition} while the captured session save is held cannot resurrect it afterward`, async () => {
    const h = await prepared();
    const other = await h.queue.create('Other host');
    let entered!: () => void, release!: () => void;
    const held = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const resume = new Promise<void>((resolve) => {
      release = resolve;
    });
    h.holdSaves(async () => {
      h.holdSaves(undefined);
      entered();
      await resume;
    });
    const flushing = h.shared.flushForRestart();
    try {
      await held;
      const changing =
        transition === 'switch'
          ? h.shared.join(inviteUrl(SHARED_BASE_URL, other.token), 'Other guest')
          : h.shared.deleteGroupIdentity(h.shared.shareUrl);
      release();
      await Promise.all([flushing, changing]);
      const restored = await h.reload();
      assert.equal(restored.session?.token ?? null, transition === 'switch' ? other.token : null);
      assert.equal(h.shared.session?.token ?? null, transition === 'switch' ? other.token : null);
      if (transition === 'delete') {
        await assert.rejects(() => h.queue.get(h.host.token, h.host), { status: 403 });
        assert.equal(
          h.shared.savedGroups.some((s) => s.invite.includes(h.host.token)),
          false,
        );
      }
    } finally {
      release();
      h.close();
    }
  });
}

test('closure explicit online retry: failed follow-up read preserves the committed identity through another reload and retry', async () => {
  const h = await prepared();
  try {
    h.arm('before request');
    await assert.rejects(() => h.shared.comeHere());
    const original = structuredClone(h.shared.session!.onlineActions![0]);
    const restored = await h.reload();
    h.arm('snapshot query');
    await assert.rejects(() => restored.retryOnlineActions());
    const persisted = await h.reload();
    assert.deepEqual(persisted.session!.onlineActions, [original]);
    assert.equal(
      (await h.queue.get(h.host.token, h.friend)).metadata.notifications.filter(
        (n) => n.kind === 'come-here',
      ).length,
      1,
    );
    await persisted.retryOnlineActions();
    assert.equal((await h.reload()).pendingOnlineActions, 0);
    assert.equal(
      (await h.queue.get(h.host.token, h.friend)).metadata.notifications.filter(
        (n) => n.kind === 'come-here',
      ).length,
      1,
    );
    const receipts = await h.t.run((ctx) => ctx.db.query('operations').collect());
    assert.equal(receipts.filter((r) => r.key === original.id).length, 1);
  } finally {
    h.close();
  }
});

for (const deletion of ['identity', 'all memberships'] as const) {
  test(`closure delete ${deletion}: a held deletion rejects transitions before creating any new membership`, async () => {
    const h = await prepared();
    const other = await h.queue.create('Other host');
    let entered!: () => void, release!: () => void;
    const held = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const resume = new Promise<void>((resolve) => {
      release = resolve;
    });
    h.holdMutations(async () => {
      h.holdMutations(undefined);
      entered();
      await resume;
    });
    const deleting =
      deletion === 'identity'
        ? h.shared.deleteGroupIdentity(h.shared.shareUrl)
        : h.shared.deleteAllMemberships();
    try {
      await held;
      const before = h.requests.length;
      await assert.rejects(
        () => h.shared.join(inviteUrl(SHARED_BASE_URL, other.token), 'New Name'),
        /change is already in progress/,
      );
      await assert.rejects(() => h.shared.create([], 'New group'), /change is already in progress/);
      await assert.rejects(() => h.shared.leave(), /change is already in progress/);
      await assert.rejects(() => h.shared.deleteAllMemberships(), /change is already in progress/);
      await assert.rejects(
        () => h.shared.deleteGroupIdentity(h.shared.shareUrl),
        /change is already in progress/,
      );
      await assert.rejects(
        () => h.shared.renameMember('Must not survive'),
        /deletion is in progress/,
      );
      await assert.rejects(
        () => h.shared.reportContent(report('group', h)),
        /deletion is in progress/,
      );
      assert.throws(
        () => h.shared.patch(item.id, { note: 'Must not survive' }),
        /deletion is in progress/,
      );
      assert.equal(h.requests.length, before);
      release();
      await deleting;
      assert.equal(h.shared.session, null);
      assert.deepEqual(h.shared.savedGroups, []);
      assert.equal((await h.reload()).session, null);
      assert.equal((await h.queue.get(other.token, other)).metadata.members.length, 1);
      await assert.rejects(() => h.queue.get(h.host.token, h.host), { status: 403 });
    } finally {
      release();
      await deleting.catch(() => {});
      h.close();
    }
  });
}

test('closure delete all memberships: deletion remains locked after clearing the active group and while erasing a saved inactive identity', async () => {
  const h = await prepared();
  const other = await h.queue.create('Other host');
  await h.shared.join(inviteUrl(SHARED_BASE_URL, other.token), 'Saved guest');
  await h.shared.join(h.shared.savedGroups[0].invite);
  let entered!: () => void, release!: () => void;
  const held = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const resume = new Promise<void>((resolve) => {
    release = resolve;
  });
  h.holdMutations(async () => {
    if (h.shared.session === null) {
      h.holdMutations(undefined);
      entered();
      await resume;
    }
  });
  const deleting = h.shared.deleteAllMemberships();
  try {
    await held;
    assert.equal(h.shared.session, null, 'the active identity has already been erased');
    await assert.rejects(
      () => h.shared.create([], 'Must not exist'),
      /change is already in progress/,
    );
    await assert.rejects(
      () => h.shared.join(inviteUrl(SHARED_BASE_URL, other.token), 'Must not exist'),
      /change is already in progress/,
    );
    release();
    await deleting;
    assert.deepEqual(h.shared.savedGroups, []);
    assert.equal((await h.reload()).session, null);
    assert.equal((await h.queue.get(other.token, other)).metadata.members.length, 1);
    assert.equal(
      (await h.stored()).length,
      2,
      'no attempted concurrent creation reached the backend',
    );
  } finally {
    release();
    await deleting.catch(() => {});
    h.close();
  }
});

test('closure delete all memberships: an already committing join must settle before deletion can claim success', async () => {
  const h = await prepared();
  const other = await h.queue.create('Other host');
  let entered!: () => void, release!: () => void;
  const held = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const resume = new Promise<void>((resolve) => {
    release = resolve;
  });
  let seen = 0;
  h.holdMutations(async () => {
    if (++seen === 2) {
      h.holdMutations(undefined);
      entered();
      await resume;
    }
  });
  const joining = h.shared.join(inviteUrl(SHARED_BASE_URL, other.token), 'New guest');
  try {
    await held;
    await assert.rejects(() => h.shared.deleteAllMemberships(), /change is already in progress/);
    release();
    await joining;
    await h.shared.deleteAllMemberships();
    assert.deepEqual(h.shared.savedGroups, []);
    assert.equal((await h.queue.get(other.token, other)).metadata.members.length, 1);
    await assert.rejects(() => h.queue.get(h.host.token, h.host), { status: 403 });
  } finally {
    release();
    await joining.catch(() => {});
    h.close();
  }
});
