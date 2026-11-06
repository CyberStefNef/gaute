import test from 'node:test';
import { groupApi } from './group-harness';
import assert from 'node:assert/strict';
import { ConvexError } from 'convex/values';
import { database } from './convex-fixture';
import { type GroupMethod } from '../src/lib/group-client';
import { createGroupBackend } from './group-http-backend';
import { SharedQueueSync } from '../src/lib/shared-queue';
import { SHARED_BASE_URL, type SharedSession } from '../src/lib/shared-protocol';
import { routeFixture } from './route-fixture';

const PUSH_TOKEN = 'ExpoPushToken[aaaaaaaaaaaaaaaaaaaaaa]';
type Fault =
  | 'before request'
  | 'mutation response'
  | 'snapshot query'
  | 'local save'
  | 'acknowledgement save';

// Use the production Convex HTTP client, registered mutations, and real model.
// The transport fails at a named boundary; assertions observe persisted server
// records and the rehydrated controller, rather than mocking mutation results.
async function harness(setup?: (db: ReturnType<typeof database>, host: any) => Promise<void>) {
  const db = database();
  const host = await db.queue.create('Host');
  const friend = await db.queue.member(host.token, { name: 'Friend' });
  await db.seedVenue('bar', 'Bar');
  await setup?.(db, host);
  const initial: SharedSession = {
    ...host,
    snapshot: await db.queue.get(host.token, host),
    baseUrl: SHARED_BASE_URL,
    installationId: 'device',
    memberName: 'Host',
    outbox: [],
  };
  const state = new Map<string, unknown>([['convexSession', initial]]);
  let fault: Fault | undefined;
  let mutationSeen = false;
  let afterMutation: (() => Promise<void>) | undefined;
  const backend = createGroupBackend('https://gaute.test', (async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    const method = body.path.slice('groupHarness:'.length) as GroupMethod;
    const args = body.args[0];
    if (fault === 'before request' || (fault === 'snapshot query' && mutationSeen)) {
      fault = undefined;
      throw new TypeError('Injected transport failure');
    }
    let result;
    try {
      result =
        method === 'snapshot'
          ? await db.t.query(groupApi.snapshot, args)
          : await db.t.mutation(groupApi[method as keyof typeof groupApi], args);
    } catch (error) {
      if (!(error instanceof ConvexError)) throw error;
      return Response.json({ status: 'error', errorMessage: error.message, errorData: error.data });
    }
    if (method !== 'snapshot') {
      mutationSeen = true;
      await afterMutation?.();
      if (fault === 'mutation response') {
        fault = undefined;
        throw new TypeError('Injected lost response after commit');
      }
    }
    return Response.json({ status: 'success', value: result });
  }) as typeof fetch);
  const make = () =>
    new SharedQueueSync(() => {}, {
      request: backend.request,
      close: backend.close,
      subscribe: () => () => {},
      readState: async <T>(key: string) => structuredClone(state.get(key) ?? null) as T | null,
      writeState: async (key, value) => {
        if (
          (fault === 'local save' || (fault === 'acknowledgement save' && mutationSeen)) &&
          key === 'convexSession'
        ) {
          fault = undefined;
          throw new Error('Injected disk failure');
        }
        state.set(key, structuredClone(value));
      },
    });
  const shared = make();
  await shared.hydrate();
  return {
    ...db,
    host,
    friend,
    shared,
    backend,
    state,
    afterMutation: (hold: (() => Promise<void>) | undefined) => {
      afterMutation = hold;
    },
    arm: (next: Fault) => {
      mutationSeen = false;
      fault = next;
    },
    reload: async () => {
      const next = make();
      await next.hydrate();
      return next;
    },
    snapshot: () => db.queue.get(host.token, host),
  };
}
type Harness = Awaited<ReturnType<typeof harness>>;
type Scenario = {
  id: string;
  setup?: Parameters<typeof harness>[0];
  run: (shared: SharedQueueSync, h: Harness) => Promise<unknown>;
  check: (h: Harness) => Promise<void>;
};
const scenarios: Scenario[] = [
  {
    id: 'current-bar',
    run: (s) => s.setCurrentBar('bar'),
    check: async (h) => assert.equal((await h.snapshot()).metadata.currentVenueId, 'bar'),
  },
  {
    id: 'member-check-in',
    run: (s) => s.checkIn('bar'),
    check: async (h) => {
      assert.equal(
        (await h.snapshot()).metadata.members.find((m) => m.id === h.host.memberId)
          ?.checkedInVenueId,
        'bar',
      );
      const peer = await h.queue.get(h.host.token, h.friend);
      assert.equal(peer.metadata.notifications.filter((n) => n.kind === 'check-in').length, 1);
    },
  },
  {
    id: 'member-travel',
    run: (s) => s.onMyWay('bar', 15),
    check: async (h) =>
      assert.equal(
        (await h.snapshot()).metadata.members.find((m) => m.id === h.host.memberId)?.travel
          ?.venueId,
        'bar',
      ),
  },
  {
    id: 'member-travel-cancel',
    setup: async ({ queue }, host) => {
      await queue.presence(host.token, { scope: 'travel', venueId: 'bar', etaMinutes: 15 }, host);
    },
    run: (s) => s.onMyWay(null),
    check: async (h) =>
      assert.equal(
        (await h.snapshot()).metadata.members.find((m) => m.id === h.host.memberId)?.travel,
        undefined,
      ),
  },
  {
    id: 'push-subscribe',
    run: (s) => s.enablePush(PUSH_TOKEN, 'en'),
    check: async (h) => {
      const subscriptions = await h.t.run((ctx) => ctx.db.query('pushSubscriptions').collect());
      assert.equal(subscriptions.length, 1);
      assert.equal(subscriptions[0].token, PUSH_TOKEN);
      assert.equal((await h.reload()).session?.pushToken, PUSH_TOKEN);
    },
  },
  {
    id: 'notifications-read',
    run: (s) => s.readNotifications(1),
    check: async (h) => assert.equal((await h.snapshot()).metadata.notificationsReadRevision, 1),
  },
  {
    id: 'payment-start',
    run: (s) => s.paymentRound('start'),
    check: async (h) => {
      const payments = (await h.snapshot()).metadata.paymentRounds!;
      assert.equal(payments.order.length, 2);
      assert.equal(payments.version, 0);
      assert.deepEqual(payments.counts, {});
    },
  },
  {
    id: 'rating-reveal',
    setup: async ({ queue }, host) => {
      await queue.ratings(host.token, { action: 'start', venueId: 'bar', venueName: 'Bar' }, host);
    },
    run: (s) => s.revealRatingRound(s.session!.snapshot.metadata!.rounds[0].id),
    check: async (h) => {
      const rounds = (await h.snapshot()).metadata.rounds;
      assert.equal(rounds.length, 1);
      assert.equal(rounds[0].status, 'revealed');
    },
  },
  {
    id: 'member-block',
    run: (s, h) => s.memberSafety('block', h.friend.memberId),
    check: async (h) =>
      assert.deepEqual((await h.snapshot()).metadata.blockedMemberIds, [h.friend.memberId]),
  },
  {
    id: 'member-unblock',
    setup: async ({ queue }, host) => {
      const peer = (await queue.get(host.token, host)).metadata.members.find(
        (m) => m.id !== host.memberId,
      )!;
      await queue.safety(host.token, { action: 'block', memberId: peer.id }, host);
    },
    run: (s, h) => s.memberSafety('unblock', h.friend.memberId),
    check: async (h) => assert.deepEqual((await h.snapshot()).metadata.blockedMemberIds, []),
  },
];
for (const scenario of scenarios) {
  for (const fault of [
    'before request',
    'mutation response',
    'snapshot query',
    'local save',
  ] as const) {
    test(`action fault ${scenario.id}: ${fault} permits a safe retry and reload`, async () => {
      const h = await harness(scenario.setup);
      try {
        const before = await h.snapshot();
        h.arm(fault);
        await assert.rejects(() => scenario.run(h.shared, h));
        if (fault === 'before request') assert.deepEqual(await h.snapshot(), before);
        await scenario.run(h.shared, h);
        await scenario.check(h);
        const reloaded = await h.reload();
        assert.deepEqual(reloaded.session!.snapshot, await h.snapshot());
      } finally {
        h.backend.close();
      }
    });
  }
}

for (const fault of ['mutation response', 'snapshot query'] as const) {
  test(`final rating vote recovers after lost ${fault} without changing its score`, async () => {
    const h = await harness(async ({ queue }, host) => {
      await queue.ratings(host.token, { action: 'start', venueId: 'bar', venueName: 'Bar' }, host);
      const round = (await queue.get(host.token, host)).metadata.rounds[0];
      const friend = (await queue.get(host.token, host)).metadata.members.find(
        (m) => m.id !== host.memberId,
      )!;
      // Remove the other eligible voter before the host casts the final vote.
      await queue.safety(host.token, { action: 'remove-member', memberId: friend.id }, host);
      assert.equal(round.status, 'voting');
    });
    try {
      const roundId = h.shared.session!.snapshot.metadata!.rounds[0].id;
      h.arm(fault);
      await assert.rejects(() => h.shared.voteRating(roundId, 5));
      assert.equal((await h.snapshot()).metadata.rounds[0].status, 'revealed');
      await h.shared.voteRating(roundId, 5);
      const recovered = (await h.snapshot()).metadata.rounds[0];
      assert.equal(recovered.myScore, 5);
      await assert.rejects(() => h.shared.voteRating(roundId, 1), /revealed/);
      assert.equal((await h.snapshot()).metadata.rounds[0].myScore, 5);
    } finally {
      h.backend.close();
    }
  });
}

test('lost report response can retry without duplicating the moderation request or spending its quota twice', async () => {
  const h = await harness();
  try {
    const report = { target: 'group' as const, targetId: '', reason: 'spam' as const };
    h.arm('mutation response');
    await assert.rejects(() => h.shared.reportContent(report));
    const [committed] = await h.t.run((ctx) => ctx.db.query('contentReports').collect());
    assert.ok(committed);
    const recovered = await h.shared.reportContent(report);
    const reports = await h.t.run((ctx) => ctx.db.query('contentReports').collect());
    assert.equal(reports.length, 1);
    assert.equal(recovered, committed._id);
  } finally {
    h.backend.close();
  }
});

for (const fault of ['mutation response', 'snapshot query'] as const) {
  test(`saved route recovers one creation across reload after lost ${fault}`, async () => {
    const h = await harness();
    try {
      h.arm(fault);
      await assert.rejects(() => h.shared.saveRoute('Walk', routeFixture()));
      const [committed] = (await h.snapshot()).metadata.routes;
      assert.ok(committed);
      const reloaded = await h.reload();
      const recovered = await reloaded.saveRoute('Walk', routeFixture());
      assert.equal((await h.snapshot()).metadata.routes.length, 1);
      assert.equal(recovered.route.id, committed.id);
    } finally {
      h.backend.close();
    }
  });
}

for (const fault of ['mutation response', 'snapshot query', 'acknowledgement save'] as const) {
  for (const feature of ['payment-paid', 'report', 'route-save'] as const) {
    if (feature === 'report' && fault === 'snapshot query') continue;
    test(`durable online intent ${feature}: ${fault} recovers after reload without another effect`, async () => {
      const h = await harness(async ({ queue }, host) => {
        await queue.paymentRounds(host.token, { action: 'start' }, host);
      });
      const run = (s: SharedQueueSync) =>
        feature === 'payment-paid'
          ? s.paymentRound('paid')
          : feature === 'report'
            ? s.reportContent({ target: 'group', targetId: '', reason: 'spam' })
            : s.saveRoute('Walk', routeFixture());
      try {
        h.arm(fault);
        await assert.rejects(() => run(h.shared));
        const reloaded = await h.reload();
        assert.equal(reloaded.session!.onlineActions?.length, 1);
        // Rehydration never performs an online action without another user intent.
        const before = await h.t.run((ctx) => ctx.db.query('operations').collect());
        assert.equal(before.filter((op) => op.actionDigest).length, 1);
        await run(reloaded);
        const after = await h.t.run((ctx) => ctx.db.query('operations').collect());
        assert.equal(after.filter((op) => op.actionDigest).length, 1);
        assert.equal((await h.reload()).session!.onlineActions?.length, 0);
        assert.equal(
          Object.values((await h.snapshot()).metadata.paymentRounds!.counts).reduce(
            (a, b) => a + b,
            0,
          ),
          feature === 'payment-paid' ? 1 : 0,
        );
        assert.equal((await h.snapshot()).metadata.routes.length, feature === 'route-save' ? 1 : 0);
        assert.equal(
          (await h.t.run((ctx) => ctx.db.query('contentReports').collect())).length,
          feature === 'report' ? 1 : 0,
        );
      } finally {
        h.backend.close();
      }
    });
  }
}

test('online action intent storage must commit before a mutation starts, then an explicit retry can continue', async () => {
  const h = await harness();
  try {
    h.arm('local save');
    await assert.rejects(() => h.shared.saveRoute('Walk', routeFixture()), /disk failure/);
    assert.equal((await h.snapshot()).metadata.routes.length, 0);
    assert.equal((await h.t.run((ctx) => ctx.db.query('operations').collect())).length, 0);
    await h.shared.saveRoute('Walk', routeFixture());
    assert.equal((await h.snapshot()).metadata.routes.length, 1);
  } finally {
    h.backend.close();
  }
});

test('payment retry recovers its original effect after another member has already paid the next turn', async () => {
  const h = await harness(async ({ queue }, host) => {
    await queue.paymentRounds(host.token, { action: 'start' }, host);
  });
  try {
    h.arm('mutation response');
    await assert.rejects(() => h.shared.paymentRound('paid'));
    const committed = (await h.snapshot()).metadata.paymentRounds!;
    await h.queue.paymentRounds(
      h.host.token,
      { action: 'paid', id: 'peer-next-payment', expectedVersion: committed.version },
      h.friend,
    );
    await (await h.reload()).paymentRound('paid');
    const after = (await h.snapshot()).metadata.paymentRounds!;
    assert.equal(
      Object.values(after.counts).reduce((a, b) => a + b, 0),
      2,
    );
    assert.equal(after.version, committed.version + 1);
  } finally {
    h.backend.close();
  }
});

test('permanent payment conflict clears only its intent, refreshes state, and allows a subsequent explicit payment', async () => {
  const h = await harness(async ({ queue }, host) => {
    await queue.paymentRounds(host.token, { action: 'start' }, host);
  });
  try {
    const state = (await h.snapshot()).metadata.paymentRounds!;
    await h.queue.paymentRounds(
      h.host.token,
      { action: 'paid', id: 'concurrent-peer', expectedVersion: state.version },
      h.friend,
    );
    await assert.rejects(() => h.shared.paymentRound('paid'), /round order changed/);
    assert.equal(h.shared.session!.onlineActions?.length, 0);
    assert.equal(h.shared.session!.snapshot.metadata!.paymentRounds!.version, state.version + 1);
    await h.shared.paymentRound('paid');
    assert.equal(
      Object.values((await h.snapshot()).metadata.paymentRounds!.counts).reduce((a, b) => a + b, 0),
      2,
    );
  } finally {
    h.backend.close();
  }
});

test('receipts bind method, exact payload and authenticated member; deletion removes receipt authority', async () => {
  const h = await harness();
  const input = {
    action: 'save',
    id: 'receipt-route',
    name: 'Walk',
    plan: routeFixture(),
    requestId: 'action-receipt-test',
  };
  try {
    await h.t.mutation(groupApi.routes, {
      token: h.host.token,
      memberToken: h.host.memberToken,
      input,
    });
    await assert.rejects(
      () =>
        h.t.mutation(groupApi.routes, {
          token: h.host.token,
          memberToken: h.host.memberToken,
          input: { ...input, name: 'Changed' },
        }),
      /already used/,
    );
    await assert.rejects(
      () =>
        h.t.mutation(groupApi.routes, {
          token: h.host.token,
          memberToken: h.friend.memberToken,
          input,
        }),
      /already used/,
    );
    await h.queue.deleteMembership(h.host.token, h.host);
    const remaining = await h.t.run((ctx) => ctx.db.query('operations').collect());
    assert.equal(remaining.filter((op) => op.actionDigest).length, 0);
    await assert.rejects(
      () =>
        h.t.mutation(groupApi.routes, {
          token: h.host.token,
          memberToken: h.host.memberToken,
          input,
        }),
      (error) => error instanceof ConvexError && (error.data as { status: number }).status === 403,
    );
  } finally {
    h.backend.close();
  }
});

test('many online receipts cannot hide acknowledgement IDs for an offline queue edit', async () => {
  const h = await harness();
  try {
    await h.queue.apply(
      h.host.token,
      [{ id: 'offline-op', type: 'remove', itemId: 'missing' }],
      h.host,
    );
    // Seed existing receipt history without conflating operation dedup with
    // snapshot acknowledgements. Both use the same bounded-erasure table.
    const [group] = await h.stored();
    await h.t.run(async (ctx) => {
      for (let i = 0; i < 105; i++)
        await ctx.db.insert('operations', {
          groupId: group._id,
          memberId: h.host.memberId,
          key: 'action-history-' + i,
          actionDigest: 'digest',
          actionResult: { revision: i },
        });
    });
    assert.deepEqual((await h.snapshot()).acceptedOperationIds, ['offline-op']);
    assert.ok(!JSON.stringify(await h.snapshot()).includes('action-history-'));
  } finally {
    h.backend.close();
  }
});

for (const transition of ['leave', 'delete'] as const) {
  test(`an in-flight journalled route cannot restore its active identity during ${transition}`, async () => {
    const h = await harness();
    let release!: () => void;
    let committed!: () => void;
    const reached = new Promise<void>((resolve) => {
      committed = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    h.afterMutation(async () => {
      committed();
      await gate;
    });
    try {
      const saving = h.shared.saveRoute('Walk', routeFixture());
      await reached;
      const changing =
        transition === 'leave' ? h.shared.leave() : h.shared.deleteGroupIdentity(h.shared.shareUrl);
      h.afterMutation(undefined);
      release();
      const [saveResult, transitionResult] = await Promise.allSettled([saving, changing]);
      assert.equal(transitionResult.status, 'fulfilled');
      if (saveResult.status === 'rejected')
        assert.match(String(saveResult.reason), /changed|paused|Connection/);
      assert.equal(h.shared.session, null);
      assert.equal(h.state.get('convexSession'), null);
      assert.equal((await h.reload()).session, null);
      const peer = await h.queue.get(h.host.token, h.friend);
      assert.equal(peer.metadata.routes.length, transition === 'delete' ? 0 : 1);
    } finally {
      release();
      h.backend.close();
    }
  });
}

test('receipt retry accepts equivalent field order but rejects reusing the identity for a different method', async () => {
  const h = await harness();
  const credentials = { token: h.host.token, memberToken: h.host.memberToken };
  try {
    const input = {
      action: 'vote' as const,
      roundId: 'absent',
      score: 5,
      requestId: 'action-canonical-test',
      expectedState: JSON.stringify(['voting', null, 0]),
    };
    await h.queue.ratings(
      h.host.token,
      { action: 'start', venueId: 'bar', venueName: 'Bar' },
      h.host,
    );
    input.roundId = (await h.snapshot()).metadata.rounds[0].id;
    const result = await h.t.mutation(groupApi.ratings, { ...credentials, input });
    const retry = await h.t.mutation(groupApi.ratings, {
      ...credentials,
      input: {
        requestId: input.requestId,
        expectedState: input.expectedState,
        score: input.score,
        roundId: input.roundId,
        action: input.action,
      },
    });
    assert.deepEqual(retry, result);
    await assert.rejects(
      () =>
        h.t.mutation(groupApi.paymentRounds, {
          ...credentials,
          input: { requestId: input.requestId, action: 'start' },
        }),
      /already used/,
    );
  } finally {
    h.backend.close();
  }
});

test('device storage preserves an unfinished action while its group is inactive and explicitly recovers it after reopening', async () => {
  const h = await harness();
  try {
    const invite = h.shared.shareUrl;
    h.arm('mutation response');
    await assert.rejects(() => h.shared.saveRoute('Walk', routeFixture()));
    await h.shared.leave();
    const restored = await h.reload();
    assert.equal(restored.session, null);
    await restored.join(invite);
    assert.equal(restored.pendingOnlineActions, 1);
    await restored.retryOnlineActions();
    assert.equal((await h.snapshot()).metadata.routes.length, 1);
    assert.equal((await h.reload()).pendingOnlineActions, 0);
  } finally {
    h.backend.close();
  }
});

test('undo retries its original effect after a lost response and reload without undoing another payment', async () => {
  const h = await harness(async ({ queue }, host) => {
    await queue.paymentRounds(host.token, { action: 'start' }, host);
    const state = (await queue.get(host.token, host)).metadata.paymentRounds!;
    await queue.paymentRounds(
      host.token,
      { action: 'paid', id: 'first-paid', expectedVersion: state.version },
      host,
    );
  });
  try {
    h.arm('mutation response');
    await assert.rejects(() => h.shared.paymentRound('undo'));
    const state = (await h.snapshot()).metadata.paymentRounds!;
    await h.queue.paymentRounds(
      h.host.token,
      { action: 'paid', id: 'paid-after-undo', expectedVersion: state.version },
      h.friend,
    );
    const restored = await h.reload();
    await restored.paymentRound('undo');
    const after = (await h.snapshot()).metadata.paymentRounds!;
    assert.equal(after.lastPayment?.id, 'paid-after-undo');
    assert.equal(
      Object.values(after.counts).reduce((a, b) => a + b, 0),
      1,
    );
    assert.equal(restored.pendingOnlineActions, 0);
  } finally {
    h.backend.close();
  }
});
