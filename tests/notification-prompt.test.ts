import test from 'node:test';
import assert from 'node:assert/strict';
import {
  notificationPromptVersion,
  shouldPromptForNotifications,
  completeNotificationSetup,
  type AllNotificationConsent,
} from '../src/lib/notification-prompt';
const member = {
  web: false,
  shared: true,
  readonly: false,
  pushEnabled: false,
  supportsPush: true,
  seenVersion: null,
};
test('first launch asks without a group; a saved decision prevents repeat prompts', () => {
  assert.equal(shouldPromptForNotifications(member), true);
  assert.equal(
    shouldPromptForNotifications({ ...member, seenVersion: notificationPromptVersion(false) }),
    true,
  );
  assert.equal(
    shouldPromptForNotifications({ ...member, seenVersion: notificationPromptVersion(true) }),
    false,
  );
});
test('the all-alerts reset asks everyone who answered the earlier phone prompt once again', () => {
  for (const pushEnabled of [false, true]) {
    const user = { ...member, pushEnabled };
    assert.equal(
      shouldPromptForNotifications({
        ...user,
        seenVersion: 'phone-notifications-v1',
      }),
      true,
    );
    assert.equal(
      shouldPromptForNotifications({
        ...user,
        seenVersion: notificationPromptVersion(true),
      }),
      false,
    );
  }
});
test('web never prompts and a phone decision survives restarts', () => {
  assert.equal(shouldPromptForNotifications({ ...member, supportsPush: false }), true);
  assert.equal(
    shouldPromptForNotifications({
      ...member,
      supportsPush: false,
      seenVersion: notificationPromptVersion(false),
    }),
    false,
  );
  assert.equal(shouldPromptForNotifications({ ...member, web: true }), false);
  for (const patch of [{ readonly: true }, { shared: false }, { pushEnabled: true }])
    assert.equal(shouldPromptForNotifications({ ...member, ...patch }), true);
});

function setup() {
  let consent: AllNotificationConsent | null = { personId: 'alice', socialPending: true };
  const calls: string[] = [];
  const group = {
    shared: false,
    readonly: false,
    pushEnabled: false,
    pendingPushRegistration: false,
    pushConsentId: undefined as string | undefined,
    enablePush: async (_token: string, expected: null) => {
      assert.equal(expected, null, 'Registration is conditional on no later per-group decision');
      calls.push('group');
      group.pushConsentId = 'enabled';
    },
  };
  const scope = {
    personId: 'alice',
    group,
    enableSocial: async () => {
      calls.push('all-social');
    },
  };
  const input = {
    read: async () => consent,
    write: async (value: AllNotificationConsent) => {
      consent = value;
    },
    token: async (request: boolean) => {
      calls.push(request ? 'permission' : 'token');
      return 'push';
    },
    current: () => scope,
    requestPermission: true,
  };
  return {
    input,
    calls,
    group,
    scope,
    consent: () => consent,
    clear: () => {
      consent = null;
    },
  };
}
test('first-open opt-in enables friends without a group, then enrolls a joined group without resetting categories', async () => {
  const f = setup();
  await completeNotificationSetup(f.input);
  assert.deepEqual(f.calls, ['permission', 'all-social']);
  assert.equal(f.consent()?.socialPending, false);
  f.input.requestPermission = false;
  await completeNotificationSetup(f.input);
  assert.deepEqual(
    f.calls,
    ['permission', 'all-social'],
    'No token/network work after completed setup',
  );
  f.group.shared = true;
  await completeNotificationSetup(f.input);
  assert.deepEqual(f.calls, ['permission', 'all-social', 'token', 'group']);
  f.group.pushEnabled = false;
  f.group.pushConsentId = 'explicitly-disabled';
  await completeNotificationSetup(f.input);
  assert.equal(f.calls.length, 4, 'A later disable is respected');
});
test('declining, OS denial and identity switches never register notifications', async () => {
  const f = setup();
  f.clear();
  await completeNotificationSetup(f.input);
  assert.deepEqual(f.calls, []);
  const denied = setup();
  await completeNotificationSetup({ ...denied.input, token: async () => null });
  assert.deepEqual(denied.calls, []);
  assert.equal(denied.consent()?.socialPending, true);
  const switched = setup();
  switched.scope.personId = 'bob';
  await completeNotificationSetup(switched.input);
  assert.deepEqual(switched.calls, []);
});
test('an offline registration remains pending and retries without asking permission again', async () => {
  const f = setup();
  const enable = f.scope.enableSocial;
  f.scope.enableSocial = async () => {
    throw Error('offline');
  };
  await assert.rejects(completeNotificationSetup(f.input), /offline/);
  assert.equal(f.consent()?.socialPending, true);
  f.scope.enableSocial = enable;
  f.input.requestPermission = false;
  await completeNotificationSetup(f.input);
  assert.deepEqual(f.calls, ['permission', 'token', 'all-social']);
  assert.equal(f.consent()?.socialPending, false);
});
test('revocation or identity change during token acquisition fences stale setup', async () => {
  const f = setup();
  f.group.shared = true;
  f.input.token = async () => {
    f.group.pushConsentId = 'disabled-during-permission';
    return 'push';
  };
  await completeNotificationSetup(f.input);
  assert.deepEqual(f.calls, ['all-social']);
  const switched = setup();
  const original = switched.input.current;
  let owner = original();
  await completeNotificationSetup({
    ...switched.input,
    current: () => owner,
    token: async () => {
      owner = { ...owner, personId: 'bob' };
      return 'push';
    },
  });
  assert.deepEqual(switched.calls, []);
});
