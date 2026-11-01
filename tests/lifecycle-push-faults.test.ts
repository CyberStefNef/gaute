import test from 'node:test';
import assert from 'node:assert/strict';
import {
  lifecycleHarness,
  lifecyclePushToken,
  lifecycleNextPushToken,
} from './lifecycle-boundary-fixture';

async function subscribed() {
  return lifecycleHarness(async ({ queue }, host) => {
    await queue.notifications(
      host.token,
      { action: 'subscribe', pushToken: lifecyclePushToken },
      host,
    );
    return { pushToken: lifecyclePushToken };
  });
}
for (const action of ['unsubscribe', 'replace-token'] as const) {
  for (const fault of ['before request', 'mutation response', 'snapshot query'] as const) {
    test(`push ${action}: ${fault} retries to the same server and restored-device registration`, async () => {
      const h = await subscribed();
      const run = () =>
        action === 'unsubscribe'
          ? h.shared.disablePush()
          : h.shared.enablePush(lifecycleNextPushToken, 'nb');
      try {
        h.arm(fault);
        await assert.rejects(run);
        await run();
        const subscriptions = await h.t.run((ctx) => ctx.db.query('pushSubscriptions').collect());
        assert.deepEqual(
          subscriptions.map((s) => s.token),
          action === 'unsubscribe' ? [] : [lifecycleNextPushToken],
        );
        assert.equal(
          (await h.reload()).session?.pushToken,
          action === 'unsubscribe' ? undefined : lifecycleNextPushToken,
        );
      } finally {
        h.close();
      }
    });
  }
}
for (const ordinal of [1, 2] as const) {
  test(`push unsubscribe: failure at local save ${ordinal} is repairable by an explicit retry before reload`, async () => {
    const h = await subscribed();
    try {
      h.failSave(ordinal);
      await assert.rejects(() => h.shared.disablePush(), /local session save/);
      assert.ok(h.shared.session!.pushTokens?.includes(lifecyclePushToken));
      await h.shared.disablePush();
      assert.equal((await h.reload()).session?.pushToken, undefined);
    } finally {
      h.close();
    }
  });
}
for (const ordinal of [1, 2, 3] as const) {
  test(`push token replacement: failure at local save ${ordinal} retains one registration after explicit retry and reload`, async () => {
    const h = await subscribed();
    try {
      h.failSave(ordinal);
      await assert.rejects(
        () => h.shared.enablePush(lifecycleNextPushToken, 'nb'),
        /local session save/,
      );
      await h.shared.enablePush(lifecycleNextPushToken, 'nb');
      const subscriptions = await h.t.run((ctx) => ctx.db.query('pushSubscriptions').collect());
      assert.equal(subscriptions.length, 1);
      assert.equal(subscriptions[0].token, lifecycleNextPushToken);
      assert.equal(subscriptions[0].language, 'nb');
      assert.equal((await h.reload()).session?.pushToken, lifecycleNextPushToken);
    } finally {
      h.close();
    }
  });
}

test('a lost old-token unsubscribe during rotation retries without re-enabling the old device registration', async () => {
  const h = await subscribed();
  try {
    h.arm('mutation response', 'unsubscribe');
    await assert.rejects(() => h.shared.enablePush(lifecycleNextPushToken, 'nb'));
    await h.shared.enablePush(lifecycleNextPushToken, 'nb');
    assert.deepEqual(
      (await h.t.run((ctx) => ctx.db.query('pushSubscriptions').collect())).map((s) => s.token),
      [lifecycleNextPushToken],
    );
    assert.equal((await h.reload()).session?.pushToken, lifecycleNextPushToken);
  } finally {
    h.close();
  }
});
