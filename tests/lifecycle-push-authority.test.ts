import test from 'node:test';
import assert from 'node:assert/strict';
import {
  lifecycleHarness,
  lifecyclePushToken,
  lifecycleNextPushToken,
} from './lifecycle-boundary-fixture';

// A failed enable can still have committed remotely. Leaving or opting out must
// revoke every possible registration without first re-enabling notifications.
for (const origin of ['first subscription', 'token rotation'] as const) {
  for (const fault of ['mutation response', 'snapshot query', 'post-commit local save'] as const) {
    for (const cleanup of ['disable', 'leave'] as const) {
      test(`${origin}, lost ${fault}: reload then ${cleanup} revokes orphaned push authority`, async () => {
        const h = await lifecycleHarness(async ({ queue }, host) => {
          if (origin === 'first subscription') return;
          await queue.notifications(
            host.token,
            { action: 'subscribe', pushToken: lifecyclePushToken },
            host,
          );
          return { pushToken: lifecyclePushToken };
        });
        try {
          if (fault === 'post-commit local save') {
            h.holdMutations(async () => {
              h.holdMutations(undefined);
              h.failSave(1);
            });
          } else h.arm(fault, 'subscribe');
          await assert.rejects(() => h.shared.enablePush(lifecycleNextPushToken, 'nb'));
          const committed = await h.t.run((ctx) => ctx.db.query('pushSubscriptions').collect());
          assert.ok(
            committed.some((subscription) => subscription.token === lifecycleNextPushToken),
            'the subscribe really committed before the fault',
          );
          const calls = h.requests.length;
          const restored = await h.reload();
          assert.equal(
            h.requests.length,
            calls,
            'rehydration must not automatically replay subscribe',
          );
          if (cleanup === 'disable') await restored.disablePush();
          else await restored.leave();
          assert.deepEqual(await h.t.run((ctx) => ctx.db.query('pushSubscriptions').collect()), []);
          const again = await h.reload();
          if (cleanup === 'leave') assert.equal(again.session, null);
          else {
            assert.equal(again.session?.pushToken, undefined);
            await again.disablePush();
          }
          await h.queue.presence(h.host.token, { scope: 'member', venueId: 'bar' }, h.friend);
          assert.deepEqual(
            await h.t.run((ctx) => ctx.db.query('pushDeliveries').collect()),
            [],
            'a later peer check-in must not notify an opted-out device',
          );
        } finally {
          h.close();
        }
      });
    }
  }
}

for (const fault of ['mutation response', 'snapshot query'] as const) {
  test(`lost unsubscribe ${fault}: reload preserves opt-out and uncertain revocation authority without re-enabling`, async () => {
    const h = await lifecycleHarness(async ({ queue }, host) => {
      await queue.notifications(
        host.token,
        { action: 'subscribe', pushToken: lifecyclePushToken },
        host,
      );
      return { pushToken: lifecyclePushToken };
    });
    try {
      h.arm(fault, 'unsubscribe');
      await assert.rejects(() => h.shared.disablePush());
      const restored = await h.reload();
      assert.equal(restored.session!.pushToken, undefined);
      assert.deepEqual(restored.session!.pushTokens, [lifecyclePushToken]);
      await restored.disablePush();
      assert.deepEqual((await h.reload()).session!.pushTokens, []);
      assert.deepEqual(await h.t.run((ctx) => ctx.db.query('pushSubscriptions').collect()), []);
    } finally {
      h.close();
    }
  });
}
