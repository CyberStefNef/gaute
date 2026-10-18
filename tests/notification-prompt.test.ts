import test from 'node:test';
import assert from 'node:assert/strict';
import {
  notificationPromptVersion,
  shouldPromptForNotifications,
} from '../src/lib/notification-prompt';
const member = {
  web: false,
  shared: true,
  readonly: false,
  pushEnabled: false,
  supportsPush: true,
  seenVersion: null,
};
test('existing members are asked after upgrading to push support; a saved decision prevents repeat prompts', () => {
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
test('old binaries offer one upgrade decision and web, viewers and opted-in members are not prompted', () => {
  assert.equal(shouldPromptForNotifications({ ...member, supportsPush: false }), true);
  assert.equal(
    shouldPromptForNotifications({
      ...member,
      supportsPush: false,
      seenVersion: notificationPromptVersion(false),
    }),
    false,
  );
  for (const patch of [{ web: true }, { readonly: true }, { shared: false }, { pushEnabled: true }])
    assert.equal(shouldPromptForNotifications({ ...member, ...patch }), false);
});
