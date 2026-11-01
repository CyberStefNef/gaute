import test from 'node:test';
import assert from 'node:assert/strict';
import { lifecycleHarness } from './lifecycle-boundary-fixture';
import { routeFixture } from './route-fixture';

for (const action of ['route-remove', 'member-remove'] as const) {
  for (const fault of [
    'before request',
    'mutation response',
    'snapshot query',
    'local save',
  ] as const) {
    test(`group ${action}: ${fault} safely retries without restoring deleted content or membership access`, async () => {
      const h = await lifecycleHarness(async ({ queue }, host) => {
        await queue.routes(
          host.token,
          { action: 'save', id: 'existing-route', name: 'Walk', plan: routeFixture() },
          host,
        );
      });
      const run = () =>
        action === 'route-remove'
          ? h.shared.removeRoute('existing-route')
          : h.shared.memberSafety('remove-member', h.friend.memberId);
      try {
        if (fault === 'local save') h.failSave(1);
        else h.arm(fault);
        await assert.rejects(run);
        await run();
        const snapshot = await h.snapshot();
        if (action === 'route-remove') {
          assert.equal(snapshot.metadata.routes.length, 0);
          assert.equal((await h.queue.get(h.host.token, h.friend)).metadata.routes.length, 0);
        } else {
          assert.equal(
            snapshot.metadata.members.some((m) => m.id === h.friend.memberId),
            false,
          );
          await assert.rejects(() => h.queue.get(h.host.token, h.friend), { status: 403 });
        }
        assert.deepEqual((await h.reload()).session!.snapshot, snapshot);
      } finally {
        h.close();
      }
    });
  }
}
for (const fault of ['before request', 'mutation response', 'local save'] as const) {
  test(`view link creation: ${fault} recovers the same live view-only capability after retry and reload`, async () => {
    const h = await lifecycleHarness();
    try {
      if (fault === 'local save') h.failSave(1);
      else h.arm(fault);
      await assert.rejects(() => h.shared.createViewLink());
      const recovered = await h.shared.createViewLink();
      const reloaded = await h.reload();
      assert.equal(await reloaded.createViewLink(), recovered);
      const fragment = new URL(recovered).hash.slice(1);
      const token = new URLSearchParams(fragment).get('view')!;
      assert.equal((await h.queue.get(token)).access, 'view');
      assert.ok(!recovered.includes(h.host.memberToken));
      assert.ok(!recovered.includes(h.host.adminToken));
    } finally {
      h.close();
    }
  });
}
