import test from 'node:test';
import { groupApi } from './group-harness';
import assert from 'node:assert/strict';
import { database } from './convex-fixture';
import { internal } from '../convex/_generated/api';
import { groupPushText } from '../convex/pushText';
import { routeFixture } from './route-fixture';

const pushToken = 'ExpoPushToken[server-closure-test]';
async function deliveryFixture() {
  const db = database();
  const host = await db.queue.create('Host');
  const friend = await db.queue.member(host.token, { name: 'Friend' });
  await db.seedVenue('bar', 'Bar');
  await db.queue.notifications(host.token, { action: 'subscribe', pushToken }, friend);
  await db.queue.presence(host.token, { scope: 'member', venueId: 'bar' }, host);
  const [job] = await db.t.run((ctx) => ctx.db.query('pushDeliveries').collect());
  assert.ok(job);
  return { ...db, host, friend, job };
}

test('push finish replay after a committed lost response preserves its one receipt schedule', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const h = await deliveryFixture();
  const input = { id: h.job._id, ticketId: 'accepted-ticket' };
  await assert.rejects(async () => {
    await h.t.mutation(internal.push.finish, input);
    throw new Error('lost after commit');
  }, /lost after commit/);
  const saved = await h.t.run((ctx) => ctx.db.get(h.job._id));
  await h.t.mutation(internal.push.finish, input);
  const retried = await h.t.run((ctx) => ctx.db.get(h.job._id));
  assert.equal(retried?.scheduledJob, saved?.scheduledJob);
  assert.equal(retried?.ticketId, 'accepted-ticket');
  assert.equal(retried?.attempts, 0);
});

async function invokeDelivery(
  h: Awaited<ReturnType<typeof deliveryFixture>>,
  options: {
    sent: Record<string, unknown>[][];
    holdSend?: () => Promise<void>;
    loseFinishResponse?: boolean;
    receipts?: string[][];
    loseProviderResponse?: boolean;
  },
) {
  // Execute the action as a fresh module invocation; only external SDK transport
  // is substituted. Claims/completions go through registered Convex mutations.
  const [{ readFileSync }, { transformSync }, { getFunctionName }, { v }] = await Promise.all([
    import('node:fs'),
    import('esbuild'),
    import('convex/server'),
    import('convex/values'),
  ]);
  const code = transformSync(readFileSync('convex/pushDelivery.ts', 'utf8'), {
    loader: 'ts',
    format: 'cjs',
  }).code;
  class Agent {
    async close() {}
  }
  class Expo {
    async sendPushNotificationsAsync(messages: Record<string, unknown>[]) {
      options.sent.push(messages);
      await options.holdSend?.();
      if (options.loseProviderResponse) throw Error('provider response lost after accepting');
      return [{ status: 'ok', id: 'provider-ticket' }];
    }
    async getPushNotificationReceiptsAsync(ids: string[]) {
      options.receipts?.push(ids);
      return { 'provider-ticket': { status: 'ok' } };
    }
  }
  const mocks: Record<string, unknown> = {
    'expo-server-sdk': { Expo },
    undici: { Agent },
    'convex/values': { v },
    './_generated/server': { internalAction: (value: unknown) => value },
    './_generated/api': { internal },
    './pushText': { groupPushText },
  };
  const module = {
    exports: {} as { deliver: { handler: (ctx: unknown, input: unknown) => Promise<void> } },
  };
  new Function('require', 'module', 'exports', 'process', code)(
    (name: string) => {
      assert.ok(name in mocks, name);
      return mocks[name];
    },
    module,
    module.exports,
    { env: {} },
  );
  let lost = false;
  await module.exports.deliver.handler(
    {
      runMutation: async (
        reference: Parameters<typeof getFunctionName>[0],
        input: Record<string, unknown>,
      ) => {
        const name = getFunctionName(reference);
        assert.ok(name === 'push:claim' || name === 'push:finish');
        const value = await h.t.mutation(
          reference as typeof internal.push.claim,
          input as { id: typeof h.job._id },
        );
        if (name === 'push:finish' && options.loseFinishResponse && !lost) {
          lost = true;
          throw Error('completion response lost after commit');
        }
        return value;
      },
    },
    { id: h.job._id },
  );
}

test('concurrent push actions claim once and a lost committed completion cannot replace the accepted ticket', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const h = await deliveryFixture();
  const sent: Record<string, unknown>[][] = [];
  let release!: () => void;
  let started!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const sending = new Promise<void>((resolve) => {
    started = resolve;
  });
  const first = invokeDelivery(h, {
    sent,
    holdSend: () => {
      started();
      return held;
    },
    loseFinishResponse: true,
  });
  await sending;
  await invokeDelivery(h, { sent });
  assert.equal(sent.length, 1);
  release();
  await first;
  const saved = await h.t.run((ctx) => ctx.db.get(h.job._id));
  assert.equal(saved?.ticketId, 'provider-ticket');
  assert.equal(saved?.attempts, 0);
  assert.equal(saved?.deliveryAttempt, undefined);
  const schedules = await h.t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect());
  const receiptSchedule = schedules.find((job) => job._id === saved!.scheduledJob);
  assert.ok(receiptSchedule);
  assert.equal(
    schedules.filter(
      (job) => job.name === receiptSchedule.name && job.scheduledTime > Date.now() + 800000,
    ).length,
    1,
  );
});

test('restarted push action polls its durable accepted ticket and removes the completed job without resending', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const h = await deliveryFixture();
  const sent: Record<string, unknown>[][] = [],
    receipts: string[][] = [];
  await invokeDelivery(h, { sent, loseFinishResponse: true });
  await h.t.run((ctx) =>
    ctx.db.patch(h.job._id, { nextAttemptAt: Date.now() - 1, scheduledJob: undefined }),
  );
  await h.t.mutation(internal.push.recover, {});
  await invokeDelivery(h, { sent, receipts });
  assert.equal(sent.length, 1);
  assert.deepEqual(receipts, [['provider-ticket']]);
  assert.equal(await h.t.run((ctx) => ctx.db.get(h.job._id)), null);
  await invokeDelivery(h, { sent, receipts });
  assert.equal(sent.length, 1);
  assert.equal(receipts.length, 1);
});

test('expired push claim recovers after restart and stale completion cannot overwrite the newer attempt', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const h = await deliveryFixture();
  await assert.rejects(async () => {
    await h.t.mutation(internal.push.claim, { id: h.job._id });
    throw Error('claim response lost after commit');
  }, /response lost/);
  const first = await h.t.run((ctx) => ctx.db.get(h.job._id));
  assert.ok(first?.deliveryAttempt);
  assert.equal(await h.t.mutation(internal.push.claim, { id: h.job._id }), null);
  await h.t.run((ctx) =>
    ctx.db.patch(h.job._id, { leaseUntil: Date.now() - 1, scheduledJob: undefined }),
  );
  await h.t.mutation(internal.push.recover, {});
  const second = await h.t.mutation(internal.push.claim, { id: h.job._id });
  assert.ok(second);
  assert.notEqual(second.deliveryAttempt, first.deliveryAttempt);
  await h.t.mutation(internal.push.finish, {
    id: h.job._id,
    attempt: first.deliveryAttempt,
    ticketId: 'stale-ticket',
  });
  assert.equal((await h.t.run((ctx) => ctx.db.get(h.job._id)))?.ticketId, undefined);
  await h.t.mutation(internal.push.finish, {
    id: h.job._id,
    attempt: second.deliveryAttempt,
    ticketId: 'current-ticket',
  });
  const saved = await h.t.run((ctx) => ctx.db.get(h.job._id));
  await h.t.mutation(internal.push.finish, {
    id: h.job._id,
    attempt: second.deliveryAttempt,
    retry: true,
  });
  assert.deepEqual(await h.t.run((ctx) => ctx.db.get(h.job._id)), saved);
});

test('lost provider response retries with the same event identity and bounded backoff while delivery remains uncertain', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const h = await deliveryFixture();
  const sent: Record<string, unknown>[][] = [];
  await invokeDelivery(h, { sent, loseProviderResponse: true });
  const uncertain = await h.t.run((ctx) => ctx.db.get(h.job._id));
  assert.equal(uncertain?.attempts, 1);
  assert.equal(uncertain?.ticketId, undefined);
  assert.ok(uncertain!.nextAttemptAt > Date.now());
  await invokeDelivery(h, { sent });
  assert.equal(sent.length, 1);
  await h.t.run((ctx) => ctx.db.patch(h.job._id, { nextAttemptAt: Date.now() - 1 }));
  await invokeDelivery(h, { sent });
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[1][0].data, sent[0][0].data);
  assert.equal((await h.t.run((ctx) => ctx.db.get(h.job._id)))?.ticketId, 'provider-ticket');
});

for (const cancellation of ['unsubscribe', 'membership deletion', 'block'] as const) {
  test(`push claim and completion after ${cancellation} never recreate recipient delivery authority`, async (context) => {
    context.mock.timers.enable({ apis: ['setTimeout'] });
    const h = await deliveryFixture();
    const claimed = await h.t.mutation(internal.push.claim, { id: h.job._id });
    assert.ok(claimed);
    if (cancellation === 'unsubscribe')
      await h.queue.notifications(h.host.token, { action: 'unsubscribe', pushToken }, h.friend);
    else if (cancellation === 'membership deletion')
      await h.queue.deleteMembership(h.host.token, h.friend);
    else
      await h.queue.safety(h.host.token, { action: 'block', memberId: h.host.memberId }, h.friend);
    await h.t.mutation(internal.push.finish, {
      id: h.job._id,
      attempt: claimed.deliveryAttempt,
      ticketId: 'late-ticket',
    });
    await h.t.mutation(internal.push.recover, {});
    await h.t.mutation(internal.push.recover, {});
    assert.equal(await h.t.run((ctx) => ctx.db.get(h.job._id)), null);
    const sent: Record<string, unknown>[][] = [];
    await invokeDelivery(h, { sent });
    assert.deepEqual(sent, []);
  });
}

test('creation expiry replay after a lost response reads durable status and cannot erase committed or deleted creations', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const { queue, t } = database();
  const abandoned = await queue.prepareCreate();
  const committed = await queue.prepareCreate();
  const deleted = await queue.prepareCreate();
  const created = await queue.create('Host', committed);
  await queue.deleteMembership(deleted.token, deleted);
  await t.run(async (ctx) => {
    for (const row of await ctx.db.query('groupCreations').collect())
      await ctx.db.patch(row._id, { expiresAt: Date.now() - 1 });
  });
  await assert.rejects(async () => {
    assert.equal(await t.mutation(internal.groups.expireCreations, {}), 1);
    throw Error('expiry response lost after commit');
  }, /response lost/);
  assert.equal(await t.mutation(internal.groups.expireCreations, {}), 0);
  assert.equal(await t.mutation(internal.groups.expireCreations, {}), 0);
  assert.equal((await queue.create('Host', committed)).memberId, created.memberId);
  await assert.rejects(() => queue.create('Abandoned', abandoned), { status: 409 });
  await assert.rejects(() => queue.create('Deleted', deleted), { status: 409 });
  assert.equal((await t.run((ctx) => ctx.db.query('groupCreations').collect())).length, 1);
});

test('duplicate deletion continuations after a lost committed page preserve peers and finish without the original client', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const { queue, t } = database(true);
  const host = await queue.create('Host');
  const friend = await queue.member(host.token, { name: 'Friend' });
  await t.mutation(groupApi.deleteMembership, {
    token: host.token,
    memberToken: host.memberToken,
  });
  const group = (await t.run((ctx) => ctx.db.query('groups').first()))!;
  const input = { groupId: group._id, continuation: group.metadata.deletion.continuation };
  await assert.rejects(async () => {
    await t.mutation(internal.groups.continueDeletion, input);
    throw Error('deletion page response lost after commit');
  }, /response lost/);
  assert.equal(await t.mutation(internal.groups.continueDeletion, input), null);
  const progressed = (await t.run((ctx) => ctx.db.get(group._id)))!;
  const next = { groupId: group._id, continuation: progressed.metadata.deletion.continuation };
  const results = await Promise.all([
    t.mutation(internal.groups.continueDeletion, next),
    t.mutation(internal.groups.continueDeletion, next),
  ]);
  assert.ok(results.some((value) => value === null));
  assert.equal(await t.mutation(internal.groups.continueDeletion, input), null);
  await t.finishAllScheduledFunctions(() => context.mock.timers.tick(0));
  const snapshot = await queue.get(host.token, friend);
  assert.deepEqual(
    snapshot.metadata.members.map((member) => member.id),
    [friend.memberId],
  );
  await assert.rejects(() => queue.get(host.token, host), { status: 403 });
  assert.equal(await t.mutation(internal.groups.continueDeletion, input), null);
});

test('deletion recovery replay after a lost response and restored missing schedules completes once and remains inert after group removal', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const { queue, t } = database(true);
  const host = await queue.create('Host');
  const friend = await queue.member(host.token, { name: 'Friend' });
  await t.mutation(groupApi.deleteMembership, {
    token: host.token,
    memberToken: host.memberToken,
  });
  await t.run(async (ctx) => {
    for (const job of await ctx.db.system.query('_scheduled_functions').collect())
      if (job.state.kind === 'pending') await ctx.scheduler.cancel(job._id);
  });
  await assert.rejects(async () => {
    await t.mutation(internal.groups.recoverDeletions, {});
    throw Error('recovery response lost after commit');
  }, /response lost/);
  await t.mutation(internal.groups.recoverDeletions, {});
  await t.finishAllScheduledFunctions(() => context.mock.timers.tick(0));
  assert.deepEqual(
    (await queue.get(host.token, friend)).metadata.members.map((member) => member.id),
    [friend.memberId],
  );
  await queue.deleteMembership(host.token, friend);
  await t.mutation(internal.groups.recoverDeletions, {});
  await t.mutation(internal.groups.recoverDeletions, {});
  await t.finishAllScheduledFunctions(() => context.mock.timers.tick(0));
  assert.deepEqual(await t.run((ctx) => ctx.db.query('groups').collect()), []);
  assert.deepEqual(await t.run((ctx) => ctx.db.query('members').collect()), []);
});

async function moderationFixture(resolution: 'dismiss' | 'remove' | 'suspend') {
  const db = database();
  const host = await db.queue.create('Host');
  const friend = await db.queue.member(host.token, { name: 'Friend' });
  await db.queue.apply(
    host.token,
    [
      {
        id: 'seed',
        type: 'add',
        itemId: 'item',
        item: {
          id: 'item',
          venueId: 'bar',
          venue: 'Bar',
          beer: 'Lager',
          price: 59,
          ml: 500,
          condition: '',
          note: '',
          done: false,
          rank: 0,
          addedAt: '2026-10-29',
        },
      },
    ],
    friend,
  );
  const target = resolution === 'remove' ? 'item' : 'member';
  const result = await db.queue.safety(
    host.token,
    {
      action: 'report',
      target,
      targetId: target === 'item' ? 'item' : friend.memberId,
      reason: 'other',
      details: 'Operator review required',
    },
    host,
  );
  assert.ok('reportId' in result);
  return { ...db, host, friend, reportId: result.reportId };
}
for (const resolution of ['dismiss', 'remove', 'suspend'] as const) {
  test(`moderation ${resolution} committed response loss survives a fresh invocation and duplicate operator attempts cannot repeat effects`, async () => {
    const h = await moderationFixture(resolution);
    const input = { reportId: h.reportId, resolution };
    await assert.rejects(async () => {
      await h.t.mutation(internal.moderation.resolve, input);
      throw Error('operator response lost after commit');
    }, /response lost/);
    const report = await h.t.run((ctx) => ctx.db.get(h.reportId));
    const saved = await h.queue.get(h.host.token, h.host);
    assert.equal(report?.status, 'resolved');
    assert.equal(report.resolution, resolution);
    assert.equal(saved.items.length, resolution === 'dismiss' ? 1 : 0);
    if (resolution === 'suspend')
      await assert.rejects(() => h.queue.get(h.host.token, h.friend), { status: 403 });
    else assert.ok(await h.queue.get(h.host.token, h.friend));
    await assert.rejects(
      () => h.t.mutation(internal.moderation.resolve, input),
      /Open report not found/,
    );
    assert.deepEqual(await h.t.run((ctx) => ctx.db.get(h.reportId)), report);
    assert.deepEqual(await h.queue.get(h.host.token, h.host), saved);
    assert.deepEqual(await h.t.query(internal.moderation.pending, {}), []);
  });

  test(`concurrent moderation ${resolution} operators resolve one report once and retain the winning durable decision`, async () => {
    const h = await moderationFixture(resolution);
    const input = { reportId: h.reportId, resolution };
    const results = await Promise.allSettled([
      h.t.mutation(internal.moderation.resolve, input),
      h.t.mutation(internal.moderation.resolve, input),
    ]);
    assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
    assert.equal(results.filter((result) => result.status === 'rejected').length, 1);
    assert.equal((await h.t.run((ctx) => ctx.db.get(h.reportId)))?.resolution, resolution);
    const state = await h.queue.get(h.host.token, h.host);
    assert.equal(state.items.length, resolution === 'dismiss' ? 1 : 0);
    const members = await h.t.run((ctx) => ctx.db.query('members').collect());
    assert.equal(
      members.find((member) => member.key === h.friend.memberId)?.value.suspended === true,
      resolution === 'suspend',
    );
  });

  test(`moderation ${resolution} after reporter deletion cannot restore the removed report or member`, async (context) => {
    context.mock.timers.enable({ apis: ['setTimeout'] });
    const h = await moderationFixture(resolution);
    await h.queue.deleteMembership(h.host.token, h.host);
    const saved = await h.queue.get(h.host.token, h.friend);
    assert.equal(await h.t.run((ctx) => ctx.db.get(h.reportId)), null);
    await assert.rejects(
      () => h.t.mutation(internal.moderation.resolve, { reportId: h.reportId, resolution }),
      /Open report not found/,
    );
    assert.deepEqual(await h.queue.get(h.host.token, h.friend), saved);
    assert.deepEqual(
      saved.metadata.members.map((member) => member.id),
      [h.friend.memberId],
    );
  });
}

test('moderation expiry replay and concurrent invocations remove only durably resolved old reports', async (context) => {
  const now = Date.now();
  context.mock.timers.enable({ apis: ['setTimeout'] });
  context.mock.method(Date, 'now', () => now);
  const h = await moderationFixture('dismiss');
  const group = (await h.t.run((ctx) => ctx.db.query('groups').first()))!;
  const old = now - 91 * 86400000;
  const ids = await h.t.run(async (ctx) => {
    const common = {
      groupId: group._id,
      reporterHash: 'test',
      target: 'group' as const,
      targetId: '',
      reason: 'other',
      details: '',
      evidence: '',
      createdAt: old,
    };
    return {
      expired: await ctx.db.insert('contentReports', {
        ...common,
        status: 'resolved',
        resolution: 'dismiss',
        resolvedAt: old,
      }),
      recent: await ctx.db.insert('contentReports', {
        ...common,
        status: 'resolved',
        resolution: 'dismiss',
        resolvedAt: now,
      }),
      boundary: await ctx.db.insert('contentReports', {
        ...common,
        status: 'resolved',
        resolution: 'dismiss',
        resolvedAt: now - 90 * 86400000,
      }),
      unresolved: await ctx.db.insert('contentReports', { ...common, status: 'open' }),
    };
  });
  await assert.rejects(async () => {
    assert.equal(await h.t.mutation(internal.moderation.expire, {}), 1);
    throw Error('expiry response lost after commit');
  }, /response lost/);
  assert.deepEqual(
    await Promise.all([
      h.t.mutation(internal.moderation.expire, {}),
      h.t.mutation(internal.moderation.expire, {}),
    ]),
    [0, 0],
  );
  assert.equal(await h.t.run((ctx) => ctx.db.get(ids.expired)), null);
  for (const id of [ids.recent, ids.boundary, ids.unresolved, h.reportId])
    assert.ok(await h.t.run((ctx) => ctx.db.get(id)));
  await h.queue.deleteMembership(h.host.token, h.host);
  await h.queue.deleteMembership(h.host.token, h.friend);
  assert.equal(await h.t.mutation(internal.moderation.expire, {}), 0);
  assert.deepEqual(await h.t.query(internal.moderation.pending, {}), []);
});

for (const table of ['items', 'routes'] as const) {
  test(`operator ${table} repair restarts from lost committed cursor safely and concurrent attempts change one bounded record once`, async () => {
    const { queue, t } = database(true);
    const host = await queue.create('Host');
    const other = await queue.create('Unrelated');
    const groups = await t.run((ctx) => ctx.db.query('groups').collect());
    const hostKey = await queue.resolveId(host.token),
      otherKey = await queue.resolveId(other.token);
    const group = groups.find((row) => row.key === hostKey)!;
    const unrelated = groups.find((row) => row.key === otherKey)!;
    assert.ok(group);
    assert.ok(unrelated);
    const value = (id: string) =>
      table === 'items'
        ? {
            id,
            venueId: 'bar',
            venue: 'Bar',
            beer: 'Lager',
            price: 59,
            ml: 500,
            condition: '',
            note: 'Preserve this',
            done: false,
            rank: 0,
            addedAt: '2026-10-29',
            unexpected: 'unvalidated legacy payload',
          }
        : {
            id,
            name: 'Walk',
            createdAt: '2026-10-29',
            plan: routeFixture(),
            unexpected: 'unvalidated legacy payload',
          };
    const ids = await t.run(async (ctx) => ({
      first: await ctx.db.insert(table, {
        groupId: group._id,
        key: 'first',
        value: value('first'),
      }),
      second: await ctx.db.insert(table, {
        groupId: group._id,
        key: 'second',
        value: value('second'),
      }),
      unrelated: await ctx.db.insert(table, {
        groupId: unrelated._id,
        key: 'unrelated',
        value: value('unrelated'),
      }),
    }));
    const input = { table, cursor: null, groupId: group._id };
    await assert.rejects(async () => {
      const result = await t.mutation(internal.moderation.repairSharedRecords, input);
      assert.equal(result.repaired, 1);
      throw Error('repair response lost after commit');
    }, /response lost/);
    const replay = await t.mutation(internal.moderation.repairSharedRecords, input);
    assert.equal(replay.repaired, 0);
    assert.equal((await t.run((ctx) => ctx.db.get(group._id)))!.revision, 1);
    const next = { ...input, cursor: replay.continueCursor };
    const concurrent = await Promise.all([
      t.mutation(internal.moderation.repairSharedRecords, next),
      t.mutation(internal.moderation.repairSharedRecords, next),
    ]);
    assert.equal(
      concurrent.reduce((sum, result) => sum + result.repaired, 0),
      1,
    );
    assert.equal((await t.run((ctx) => ctx.db.get(group._id)))!.revision, 2);
    for (const id of [ids.first, ids.second]) {
      const row = await t.run((ctx) => ctx.db.get(id));
      assert.equal(Object.hasOwn(row!.value, 'unexpected'), false);
      if (table === 'items') assert.equal(row!.value.note, 'Preserve this');
      else assert.deepEqual(row!.value.plan, routeFixture());
    }
    assert.ok(
      Object.hasOwn((await t.run((ctx) => ctx.db.get(ids.unrelated)))!.value, 'unexpected'),
    );
  });

  test(`operator ${table} repair after group deletion removes only orphan records without restoring group or peer data`, async (context) => {
    context.mock.timers.enable({ apis: ['setTimeout'] });
    const { queue, t } = database();
    const host = await queue.create('Host');
    const group = (await t.run((ctx) => ctx.db.query('groups').first()))!;
    await queue.deleteMembership(host.token, host);
    const id = await t.run((ctx) =>
      ctx.db.insert(table, {
        groupId: group._id,
        key: 'orphan',
        value: { id: 'orphan', unexpected: 'stale operator import' },
      }),
    );
    const input = { table, cursor: null, groupId: group._id };
    assert.equal((await t.mutation(internal.moderation.repairSharedRecords, input)).removed, 1);
    assert.equal((await t.mutation(internal.moderation.repairSharedRecords, input)).removed, 0);
    assert.equal(await t.run((ctx) => ctx.db.get(id)), null);
    assert.equal(await t.run((ctx) => ctx.db.get(group._id)), null);
    assert.deepEqual(await t.run((ctx) => ctx.db.query('members').collect()), []);
  });
}

test('push recovery replay after a lost committed response retains one scheduled callback and purges subsequently revoked work', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const h = await deliveryFixture();
  await h.t.run((ctx) =>
    ctx.db.patch(h.job._id, {
      scheduledJob: undefined,
      ticketId: 'durable-ticket',
      nextAttemptAt: Date.now() + 900000,
    }),
  );
  await assert.rejects(async () => {
    await h.t.mutation(internal.push.recover, {});
    throw Error('recovery response lost after commit');
  }, /response lost/);
  const saved = await h.t.run((ctx) => ctx.db.get(h.job._id));
  await h.t.mutation(internal.push.recover, {});
  assert.deepEqual(await h.t.run((ctx) => ctx.db.get(h.job._id)), saved);
  await h.queue.notifications(h.host.token, { action: 'unsubscribe', pushToken }, h.friend);
  await h.t.mutation(internal.push.recover, {});
  await h.t.mutation(internal.push.recover, {});
  assert.equal(await h.t.run((ctx) => ctx.db.get(h.job._id)), null);
});

test('creation expiry resumes its bounded scheduled page after an abandoned response and leaves no expired preparations', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const { t } = database(true);
  await t.run(async (ctx) => {
    for (let index = 0; index < 101; index++)
      await ctx.db.insert('groupCreations', {
        key: 'expired-' + index,
        adminHash: 'hash',
        memberHash: 'hash',
        status: 'pending',
        expiresAt: 0,
      });
  });
  await assert.rejects(async () => {
    assert.equal(await t.mutation(internal.groups.expireCreations, {}), 100);
    throw Error('expiry page response lost after commit');
  }, /response lost/);
  assert.equal((await t.run((ctx) => ctx.db.query('groupCreations').collect())).length, 1);
  await t.finishAllScheduledFunctions(() => context.mock.timers.tick(0));
  assert.deepEqual(await t.run((ctx) => ctx.db.query('groupCreations').collect()), []);
  assert.equal(await t.mutation(internal.groups.expireCreations, {}), 0);
});

test('moderation expiry resumes its bounded scheduled page after a lost response and concurrent retry', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const { t, queue } = database(true);
  await queue.create('Host');
  const group = (await t.run((ctx) => ctx.db.query('groups').first()))!;
  await t.run(async (ctx) => {
    for (let index = 0; index < 101; index++)
      await ctx.db.insert('contentReports', {
        groupId: group._id,
        reporterHash: 'historical',
        target: 'group',
        targetId: '',
        reason: 'other',
        details: '',
        evidence: '',
        status: 'resolved',
        resolution: 'dismiss',
        resolvedAt: 0,
        createdAt: 0,
      });
  });
  await assert.rejects(async () => {
    assert.equal(await t.mutation(internal.moderation.expire, {}), 100);
    throw Error('expiry page response lost after commit');
  }, /response lost/);
  const results = await Promise.all([
    t.mutation(internal.moderation.expire, {}),
    t.mutation(internal.moderation.expire, {}),
  ]);
  assert.equal(
    results.reduce((sum, result) => (sum ?? 0) + (result ?? 0), 0),
    1,
  );
  await t.finishAllScheduledFunctions(() => context.mock.timers.tick(0));
  assert.deepEqual(await t.run((ctx) => ctx.db.query('contentReports').collect()), []);
});
