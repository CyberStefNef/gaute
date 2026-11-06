import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createGroupConnectionToast,
  type ConnectionNotice,
} from '../src/lib/group-connection-toast';

function harness() {
  const shown: { message: string; options: any }[] = [];
  const dismissed: string[] = [];
  const notice = createGroupConnectionToast(
    {
      show: (message, options) => shown.push({ message, options }),
      dismiss: (id) => dismissed.push(id),
    },
    (value) => value,
    0,
  );
  const state: ConnectionNotice = {
    scope: 'group-a:member-a',
    status: 'offline',
    pending: 0,
    error: '',
    retry: async () => {},
  };
  return { shown, dismissed, notice, state };
}

test('one connection toast updates without duplicates and clears on reconnection', () => {
  const h = harness();
  h.notice.update(h.state);
  h.notice.update({ ...h.state });
  assert.equal(h.shown.length, 1);
  assert.equal(h.shown[0].options.duration, Infinity);
  assert.equal(h.shown[0].message, 'Offline');
  assert.equal(h.shown[0].options.action.label, 'Retry');
  h.notice.update({ ...h.state, pending: 2 });
  assert.equal(h.shown.length, 1);
  h.notice.update({ ...h.state, status: 'synced' });
  assert.deepEqual(h.dismissed, ['group-connection']);
});

test('retry is callable once while pending, reports failure, and allows another try', async () => {
  const h = harness();
  let reject!: (error: Error) => void;
  let calls = 0;
  h.state.retry = () => {
    ++calls;
    return new Promise((_, no) => {
      reject = no;
    });
  };
  h.notice.update(h.state);
  const retry = h.shown[0].options.action.onClick;
  retry();
  retry();
  assert.equal(calls, 1);
  assert.equal(h.shown.at(-1)?.message, 'Reconnecting…');
  assert.equal(h.shown.at(-1)?.options.action, undefined);
  reject(Error('Network is unavailable'));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(h.shown.at(-1)?.message, 'Network is unavailable');
  assert.ok(h.shown.at(-1)?.options.action);
});

test('a late retry cannot replace another group notice or resurrect a disposed toast', async () => {
  const h = harness();
  let reject!: (error: Error) => void;
  h.state.retry = () =>
    new Promise((_, no) => {
      reject = no;
    });
  h.notice.update(h.state);
  h.shown[0].options.action.onClick();
  h.notice.update({ ...h.state, scope: 'group-b:member-b', error: 'B requires recovery' });
  const count = h.shown.length;
  reject(Error('Old A failure'));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(h.shown.length, count);
  assert.equal(h.shown.at(-1)?.message, 'B requires recovery');
  h.notice.dispose();
  assert.equal(h.dismissed.at(-1), 'group-connection');
});

test('connection notices translate transport failures but retain actionable recovery instructions', () => {
  const h = harness();
  h.notice.update({ ...h.state, error: 'Unauthenticated' });
  assert.equal(h.shown.at(-1)?.message, 'Offline');
  h.notice.update({
    ...h.state,
    pending: 2,
    error: 'Session unavailable. · changes remain saved on this device',
  });
  assert.equal(h.shown.at(-1)?.message, 'Offline');
  h.notice.update({ ...h.state, error: 'Open a new invite to reconnect to this group.' });
  assert.equal(h.shown.at(-1)?.message, 'Open a new invite to reconnect to this group.');
});
