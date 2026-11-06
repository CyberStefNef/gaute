import test from 'node:test';
import { groupApi } from './group-harness';
import assert from 'node:assert/strict';
import { ConvexError } from 'convex/values';
import { type GroupMethod } from '../src/lib/group-client';
import { createGroupBackend } from './group-http-backend';
import { SharedQueueSync } from '../src/lib/shared-queue';
import { SHARED_BASE_URL, inviteUrl, type SharedSession } from '../src/lib/shared-protocol';
import { database } from './convex-fixture';
import { lifecycleHarness } from './lifecycle-boundary-fixture';

async function accessHarness() {
  const db = database();
  const state = new Map<string, unknown>();
  let failure: { method: GroupMethod; after: boolean } | undefined;
  const backend = createGroupBackend('https://gaute.test', (async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    const method = body.path.slice('groupHarness:'.length) as GroupMethod;
    const args = body.args[0];
    const fault = failure?.method === method ? failure : undefined;
    if (fault) failure = undefined;
    if (fault && !fault.after) throw new TypeError('Request never reached server');
    let value;
    try {
      value =
        method === 'snapshot'
          ? await db.t.query(groupApi.snapshot, args)
          : await db.t.mutation(groupApi[method as keyof typeof groupApi], args);
    } catch (error) {
      if (!(error instanceof ConvexError)) throw error;
      return Response.json({ status: 'error', errorMessage: error.message, errorData: error.data });
    }
    if (fault) throw new TypeError('Committed response lost');
    return Response.json({ status: 'success', value });
  }) as typeof fetch);
  const make = () =>
    new SharedQueueSync(() => {}, {
      request: backend.request,
      close: backend.close,
      subscribe: () => () => {},
      readState: async <T>(key: string) => structuredClone(state.get(key) ?? null) as T | null,
      writeState: async (key, value) => {
        state.set(key, structuredClone(value));
      },
    });
  const shared = make();
  await shared.hydrate();
  return {
    ...db,
    state,
    shared,
    close: backend.close,
    arm: (method: GroupMethod, after: boolean) => {
      failure = { method, after };
    },
    reload: async () => {
      const restored = make();
      await restored.hydrate();
      return restored;
    },
  };
}

for (const after of [false, true]) {
  test(`creation preparation ${after ? 'response loss' : 'request failure'} allocates no member and restart safely retries`, async () => {
    const h = await accessHarness();
    try {
      h.arm('prepareCreate', after);
      await assert.rejects(() => h.shared.create([], 'Private host'), /Connection unavailable/);
      assert.equal(h.shared.session, null);
      assert.deepEqual(await h.t.run((ctx) => ctx.db.query('members').collect()), []);
      assert.deepEqual(await h.stored(), []);
      const abandoned = await h.t.run((ctx) => ctx.db.query('groupCreations').collect());
      assert.equal(abandoned.length, after ? 1 : 0);
      assert.equal(JSON.stringify(abandoned).includes('Private host'), false);
      const restored = await h.reload();
      await restored.create([], 'Private host');
      assert.equal((await h.stored()).length, 1);
      assert.equal((await h.t.run((ctx) => ctx.db.query('members').collect())).length, 1);
      assert.ok(restored.session!.memberToken);
      assert.equal(
        (await h.queue.get(restored.session!.token, restored.session!)).memberId,
        restored.session!.memberId,
      );
    } finally {
      h.close();
    }
  });

  test(`join preparation ${after ? 'response loss' : 'request failure'} creates no ghost member and restart retries once`, async () => {
    const h = await accessHarness();
    try {
      const host = await h.queue.create('Host');
      const invite = inviteUrl(SHARED_BASE_URL, host.token);
      h.arm('prepareJoin', after);
      await assert.rejects(() => h.shared.join(invite, 'Guest'), /Connection unavailable/);
      assert.equal(h.shared.session, null);
      assert.deepEqual(
        (await h.queue.get(host.token, host)).metadata.members.map((member) => member.name),
        ['Host'],
      );
      const restored = await h.reload();
      await restored.join(invite, 'Guest');
      const credentials = structuredClone(restored.session!);
      assert.deepEqual(
        (await h.queue.get(host.token, host)).metadata.members.map((member) => member.name),
        ['Host', 'Guest'],
      );
      await restored.join(invite, 'Guest');
      assert.equal(restored.session!.memberId, credentials.memberId);
      assert.equal((await h.queue.get(host.token, host)).metadata.members.length, 2);
    } finally {
      h.close();
    }
  });
}

for (const action of ['create', 'join'] as const) {
  test(`${action} request failure retains the prepared capability for one membership after restart`, async () => {
    const h = await accessHarness();
    try {
      const host = action === 'join' ? await h.queue.create('Host') : undefined;
      const run = (shared: SharedQueueSync) =>
        host
          ? shared.join(inviteUrl(SHARED_BASE_URL, host.token), 'Guest')
          : shared.create([], 'Host');
      h.arm(action === 'create' ? 'create' : 'member', false);
      await assert.rejects(() => run(h.shared), /Connection unavailable/);
      assert.equal(h.shared.session, null);
      const saved = Object.values(
        h.state.get('convexGroupIdentities') as Record<
          string,
          { memberToken: string; pendingCreate?: boolean; pendingJoin?: boolean }
        >,
      );
      assert.equal(saved.length, 1);
      assert.equal(action === 'create' ? saved[0].pendingCreate : saved[0].pendingJoin, true);
      const restored = await h.reload();
      await run(restored);
      assert.equal(restored.session!.memberToken, saved[0].memberToken);
      assert.equal((await h.stored()).length, 1);
      assert.equal(
        (await h.t.run((ctx) => ctx.db.query('members').collect())).length,
        host ? 2 : 1,
      );
    } finally {
      h.close();
    }
  });
}

for (const fault of ['before request', 'mutation response', 'local save'] as const) {
  test(`member rename ${fault} preserves credentials and converges after restart and retry`, async () => {
    const h = await lifecycleHarness();
    try {
      if (fault === 'local save') h.failSave(1);
      else h.arm(fault);
      await assert.rejects(() => h.shared.renameMember('Renamed'));
      const restored = await h.reload();
      assert.equal(restored.session!.memberToken, h.host.memberToken);
      await restored.renameMember('Renamed');
      const current = await h.snapshot();
      assert.deepEqual(
        current.metadata.members.map((member) => member.name),
        ['Renamed', 'Friend'],
      );
      assert.equal(restored.session!.memberName, 'Renamed');
      assert.equal((await h.reload()).session!.memberName, 'Renamed');
      assert.equal((await h.t.run((ctx) => ctx.db.query('members').collect())).length, 2);
    } finally {
      h.close();
    }
  });
}

for (const opening of ['saved', 'notification'] as const) {
  for (const fault of ['before request', 'local save'] as const) {
    test(`${opening} group open ${fault} preserves the active group and retries durably after restart`, async () => {
      const h = await lifecycleHarness();
      try {
        const originalInvite = h.shared.shareUrl;
        const originalGroup = h.shared.session!.snapshot.metadata!.notificationGroupId!;
        const other = await h.queue.create('Other');
        await h.shared.join(inviteUrl(SHARED_BASE_URL, other.token), 'Guest');
        const previous = h.shared.session!;
        const run = (shared: SharedQueueSync) =>
          opening === 'saved'
            ? shared.join(originalInvite)
            : shared.openNotificationGroup(originalGroup);
        // Joining a saved identity first saves the previous state, then saves activation.
        if (fault === 'local save') h.failSave(1);
        else h.arm(fault);
        await assert.rejects(() => run(h.shared));
        assert.equal(h.shared.session, previous);
        assert.equal((h.state.get('convexSession') as SharedSession).token, other.token);
        const restored = await h.reload();
        await run(restored);
        assert.equal(restored.session!.token, h.host.token);
        assert.equal((await h.reload()).session!.token, h.host.token);
        await restored.deleteGroupIdentity(originalInvite);
        assert.equal(
          restored.savedGroups.some((group) => group.invite === originalInvite),
          false,
        );
        assert.equal((await h.reload()).session, null);
      } finally {
        h.close();
      }
    });
  }
}

test('leaving persists personal mode across restart while saved credentials remain available for explicit rejoin', async () => {
  const h = await lifecycleHarness();
  try {
    const invite = h.shared.shareUrl;
    await h.shared.leave();
    const restored = await h.reload();
    assert.equal(restored.session, null);
    assert.equal(restored.savedGroups.length, 1);
    await restored.join(invite);
    assert.equal(restored.session!.memberToken, h.host.memberToken);
    await restored.deleteGroupIdentity(invite);
    assert.equal((await h.reload()).savedGroups.length, 0);
    assert.equal((await h.reload()).session, null);
  } finally {
    h.close();
  }
});

for (const fault of ['before request', 'mutation response'] as const) {
  test(`identity deletion ${fault} retains retry credentials until confirmed erasure after restart`, async () => {
    const h = await lifecycleHarness();
    try {
      const invite = h.shared.shareUrl;
      h.arm(fault);
      await assert.rejects(() => h.shared.deleteGroupIdentity(invite), /Connection unavailable/);
      assert.equal(h.shared.session!.memberToken, h.host.memberToken);
      assert.equal((h.state.get('convexSession') as SharedSession).memberToken, h.host.memberToken);
      if (fault === 'before request') assert.equal((await h.snapshot()).metadata.members.length, 2);
      else {
        const records = await h.stored();
        assert.equal(records[0].metadata.deletion?.memberId, h.host.memberId);
      }
      const restored = await h.reload();
      await restored.deleteGroupIdentity(invite);
      assert.equal(restored.session, null);
      assert.equal(restored.savedGroups.length, 0);
      assert.equal((await h.reload()).session, null);
      await assert.rejects(() => h.snapshot());
      assert.deepEqual(
        (await h.queue.get(h.host.token, h.friend)).metadata.members.map((member) => member.name),
        ['Friend'],
      );
    } finally {
      h.close();
    }
  });
}
