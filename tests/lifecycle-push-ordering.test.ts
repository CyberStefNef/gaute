import test from 'node:test';
import assert from 'node:assert/strict';
import { sharedState } from '../src/lib/app-state';
import { lifecycleHarness, lifecycleNextPushToken } from './lifecycle-boundary-fixture';
import { SharedQueueSync } from '../src/lib/shared-queue';
import { SHARED_BASE_URL, type SharedSession } from '../src/lib/shared-protocol';
import { api } from '../convex/_generated/api';
import { database } from './convex-fixture';

const existingConsent = {
  consentId: 'push-previous-copy',
  consentRevision: 1,
  consentEnabled: true,
};
const tokenlessCopy = () =>
  lifecycleHarness(async ({ queue }, host) => {
    await queue.notifications(
      host.token,
      {
        action: 'subscribe',
        pushToken: lifecycleNextPushToken,
        ...existingConsent,
      },
      host,
    );
    // This restored copy has membership credentials but no local token.
  });

for (const fault of [
  'before request',
  'mutation response',
  'snapshot query',
  'local acknowledgement',
] as const) {
  test(`tokenless consent-only opt-out recovers lost ${fault} after reload without re-enabling`, async () => {
    const h = await tokenlessCopy();
    try {
      if (fault === 'local acknowledgement') {
        h.holdMutations(async () => {
          h.holdMutations(undefined);
          h.failSave(1);
        });
      } else h.arm(fault, 'consent');
      await assert.rejects(() => h.shared.disablePush());
      assert.equal(
        (await h.snapshot()).metadata.myPushConsent?.enabled,
        fault === 'before request',
        'the fault boundary must distinguish an uncommitted opt-out from a committed one',
      );
      const restored = await h.reload();
      const intended = structuredClone(restored.session!.pushConsent);
      assert.equal(restored.session!.pushTokens?.length ?? 0, 0);
      assert.equal(sharedState(restored).pushEnabled, false);
      assert.equal(sharedState(restored).pendingPushRegistration, true);
      await restored.disablePush();
      const again = await h.reload();
      assert.equal(sharedState(again).pendingPushRegistration, false);
      const confirmed = (await h.snapshot()).metadata.myPushConsent;
      assert.ok(confirmed);
      assert.equal(confirmed.enabled, false);
      assert.ok(confirmed.revision > existingConsent.consentRevision);
      assert.deepEqual(confirmed, intended, 'retry must preserve the durable consent identity');
      assert.ok(h.requests.some(({ input }) => (input as any)?.action === 'consent'));
      assert.equal(
        h.requests.some(({ input }) => (input as any)?.action === 'subscribe'),
        false,
      );
      await h.queue.presence(h.host.token, { scope: 'member', venueId: 'bar' }, h.friend);
      assert.deepEqual(await h.t.run((ctx) => ctx.db.query('pushDeliveries').collect()), []);
    } finally {
      h.close();
    }
  });
}

test('leaving a tokenless restored copy publishes its uncertain membership-wide opt-out before clearing local state', async () => {
  const h = await tokenlessCopy();
  try {
    h.arm('before request', 'consent');
    await assert.rejects(() => h.shared.disablePush());
    const restored = await h.reload();
    await restored.leave();
    assert.equal((await h.reload()).session, null);
    assert.equal((await h.snapshot()).metadata.myPushConsent?.enabled, false);
    await assert.rejects(
      () =>
        h.queue.notifications(
          h.host.token,
          {
            action: 'subscribe',
            pushToken: lifecycleNextPushToken,
            ...existingConsent,
          },
          h.host,
        ),
      (error: any) => error.status === 409,
    );
  } finally {
    h.close();
  }
});

test('leaving a tokenless copy disables known remote membership consent without a preceding local opt-out', async () => {
  const h = await tokenlessCopy();
  try {
    assert.equal(h.shared.pendingPushRegistration, false);
    await h.shared.leave();
    assert.equal((await h.reload()).session, null);
    assert.equal((await h.snapshot()).metadata.myPushConsent?.enabled, false);
  } finally {
    h.close();
  }
});

// A single controller serializes HTTP requests, but the user's durable opt-out
// can overtake an enable callback while that callback awaits its server reply.
// In addition to final state, observe actual sharedState output during the race.
test('a delayed enable callback never publishes local opt-in after a durable opt-out', async () => {
  const h = await lifecycleHarness();
  let entered!: () => void, release!: () => void;
  const held = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const resume = new Promise<void>((resolve) => {
    release = resolve;
  });
  const published: boolean[] = [];
  let observe = false;
  h.shared.setListener(() => {
    if (observe) published.push(sharedState(h.shared).pushEnabled);
  });
  h.holdMutations(async () => {
    entered();
    await resume;
  });
  const enabling = h.shared.enablePush(lifecycleNextPushToken, 'en');
  const enabled = enabling.then(
    () => undefined,
    () => undefined,
  );
  try {
    await held;
    h.holdMutations(undefined);
    const disabling = h.shared.disablePush();
    await h.shared.flushForRestart();
    const persisted = await h.reload();
    assert.equal(sharedState(persisted).pushEnabled, false);
    assert.equal(sharedState(persisted).pendingPushRegistration, true);
    observe = true;
    release();
    await Promise.all([enabled, disabling]);
    assert.equal(
      published.includes(true),
      false,
      'no stale enable callback may publish an opted-in UI state',
    );
    const restored = await h.reload();
    assert.equal(sharedState(restored).pushEnabled, false);
    assert.equal(sharedState(restored).pendingPushRegistration, false);
    assert.deepEqual(await h.t.run((ctx) => ctx.db.query('pushSubscriptions').collect()), []);
  } finally {
    release();
    h.close();
  }
});

async function initialNativeSaveRace(older: 'enable' | 'disable') {
  const db = database();
  const host = await db.queue.create('Host');
  const state = new Map<string, unknown>([
    [
      'convexSession',
      {
        ...host,
        baseUrl: SHARED_BASE_URL,
        installationId: 'native-device',
        memberName: 'Host',
        outbox: [],
      } satisfies SharedSession,
    ],
  ]);
  let holdSave = false,
    entered!: () => void,
    release!: () => void;
  const held = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const resume = new Promise<void>((resolve) => {
    release = resolve;
  });
  const requests: unknown[] = [];
  const control = new SharedQueueSync(() => {}, {
    readState: async <T>(key: string) => structuredClone(state.get(key) ?? null) as T | null,
    writeState: async (key, value) => {
      if (holdSave && key === 'convexSession') {
        holdSave = false;
        entered();
        await resume;
      }
      state.set(key, structuredClone(value));
    },
    request: async (method, credentials, input) => {
      if (method === 'snapshot') return db.t.query(api.groups.snapshot, credentials!);
      assert.equal(method, 'notifications');
      requests.push(input);
      await db.t.mutation(api.groups.notifications, { ...credentials!, input });
      return db.t.query(api.groups.snapshot, credentials!);
    },
    subscribe: () => () => {},
    close() {},
  });
  await control.hydrate();
  holdSave = true;
  const first =
    older === 'enable' ? control.enablePush(lifecycleNextPushToken, 'en') : control.disablePush();
  const firstFinished = first.then(
    () => undefined,
    () => undefined,
  );
  try {
    await held;
    const second =
      older === 'enable' ? control.disablePush() : control.enablePush(lifecycleNextPushToken, 'en');
    const secondFinished = second.then(
      () => undefined,
      (error) => error,
    );
    release();
    await firstFinished;
    assert.equal(
      await secondFinished,
      undefined,
      'the later choice must not conflict with an older request using its consent identity',
    );
    const enabled = older === 'disable';
    assert.equal(
      requests.every((input) => (input as { consentEnabled?: boolean }).consentEnabled === enabled),
      true,
      'every dispatched request must respect the later choice; superseded work must stop before mutation',
    );
    assert.equal(sharedState(control).pushEnabled, enabled);
    assert.equal(sharedState(control).pendingPushRegistration, false);
    assert.equal(
      (state.get('convexSession') as SharedSession).pushToken,
      enabled ? lifecycleNextPushToken : undefined,
    );
    assert.deepEqual(
      (await db.t.run((ctx) => ctx.db.query('pushSubscriptions').collect())).map(
        (subscription) => subscription.token,
      ),
      enabled ? [lifecycleNextPushToken] : [],
    );
    const remote = await db.queue.get(host.token, host);
    assert.equal(remote.metadata.myPushConsent?.enabled, enabled);
  } finally {
    release();
  }
}

test('disable superseding the initial native authority save cannot be reused as an enabled consent', async () => {
  await initialNativeSaveRace('enable');
});
test('enable superseding the initial native opt-out save cannot be reused as a disabled consent', async () => {
  await initialNativeSaveRace('disable');
});
