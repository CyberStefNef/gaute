import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createNotificationConsumer,
  foregroundNotificationBehavior,
  notificationPermissionAction,
  NotificationPermissionError,
} from '../src/lib/notification-policy';

const group = 'a'.repeat(64);
test('only the visible group activity is silenced while the app is active', () => {
  const behavior = foregroundNotificationBehavior({ groupId: group }, group, true);
  assert.equal(behavior.shouldShowBanner, false);
  assert.equal(behavior.shouldPlaySound, false);
  for (const [data, visible, active] of [
    [{ groupId: group }, group, false],
    [{ groupId: 'b'.repeat(64) }, group, true],
    [{ groupId: group }, null, true],
    [{ groupId: '../invalid' }, group, true],
    [{}, group, true],
  ] as const) {
    const result = foregroundNotificationBehavior(data, visible, active);
    assert.equal(result.shouldShowBanner, true);
    assert.equal(result.shouldPlaySound, true);
  }
});

test('permission requests respect opt-in and permanent denial', () => {
  assert.equal(notificationPermissionAction(true, false, true), 'granted');
  assert.equal(notificationPermissionAction(false, true, false), 'unavailable');
  assert.equal(notificationPermissionAction(false, false, false), 'unavailable');
  assert.equal(notificationPermissionAction(false, true, true), 'request');
  assert.equal(notificationPermissionAction(false, false, true), 'settings');
  assert.equal(new NotificationPermissionError(true).settingsRequired, true);
});

test('cold-start and live delivery of one tap navigate once; failed navigation keeps the response', () => {
  let fail = true;
  const operations: string[] = [];
  const consume = createNotificationConsumer(
    (groupId) => {
      assert.equal(groupId, group);
      if (fail) throw Error('Router not ready');
      operations.push('open');
    },
    () => {
      operations.push('clear');
    },
  );
  assert.throws(() => consume('one', { groupId: group }), /Router not ready/);
  assert.deepEqual(operations, []);
  fail = false;
  consume('one', { groupId: group });
  consume('one', { groupId: group });
  consume('two', { groupId: '../invalid' });
  assert.deepEqual(operations, ['open', 'clear']);
  consume('two', { groupId: group });
  assert.deepEqual(operations, ['open', 'clear', 'open', 'clear']);
});

test('social notification payloads open only the authenticated inbox and are consumed once', () => {
  let opened = 0,
    cleared = 0,
    groups = 0;
  const consume = createNotificationConsumer(
    () => {
      groups++;
    },
    () => {
      cleared++;
    },
    () => {
      opened++;
    },
  );
  consume('social-one', {
    socialInbox: true,
    venueId: 'untrusted-ignored',
    personId: 'untrusted-ignored',
  });
  consume('social-one', { socialInbox: true });
  assert.equal(opened, 1);
  assert.equal(cleared, 1);
  assert.equal(groups, 0);
  consume('invalid', { socialInbox: 'true' });
  assert.equal(opened, 1);
});
