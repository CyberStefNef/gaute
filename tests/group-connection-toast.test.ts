import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CONNECTING_MESSAGE,
  connectionProblem,
  createGroupConnectionToast,
  OFFLINE_MESSAGE,
  SESSION_MESSAGE,
  UNREACHABLE_MESSAGE,
  type ConnectionNotice,
  type ConnectionToastTiming,
} from '../src/lib/group-connection-toast';

const immediate = { graceMs: 0, connectingPatienceMs: 0 };
const realistic = { graceMs: 4000, connectingPatienceMs: 20000 };

function harness(timing: ConnectionToastTiming = immediate) {
  const shown: { message: string; options: any }[] = [];
  const dismissed: string[] = [];
  const notice = createGroupConnectionToast(
    {
      show: (message, options) => shown.push({ message, options }),
      dismiss: (id) => dismissed.push(id),
    },
    (value) => value,
    timing,
  );
  const state: ConnectionNotice = {
    scope: 'group-a:member-a',
    status: 'offline',
    connection: 'disconnected',
    online: true,
    pending: 0,
    error: '',
    retry: async () => {},
  };
  return { shown, dismissed, notice, state, messages: () => shown.map((item) => item.message) };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));

test('classification separates a device outage, the service, the session and a first connection', () => {
  const base = { status: 'offline', connection: 'connecting', online: true };
  // Hydration before any transport connects.
  assert.equal(connectionProblem({ ...base, error: '' }), 'connecting');
  assert.equal(
    connectionProblem({ ...base, error: 'Connecting to Gaute · saved changes will retry' }),
    'connecting',
  );
  for (const error of [
    'Unauthenticated',
    'Session unavailable. · changes remain saved on this device',
    'Social connection unavailable. Your saved plans remain available.',
  ])
    assert.equal(connectionProblem({ ...base, error }), 'session', error);
  for (const error of ['Failed to fetch', 'Connection unavailable · saved changes will retry'])
    assert.equal(connectionProblem({ ...base, error }), 'unreachable', error);
  // Only the device signal, or a failure without one, is Offline.
  assert.equal(connectionProblem({ ...base, error: '', online: false }), 'offline');
  assert.equal(
    connectionProblem({ ...base, error: 'Session unavailable.', online: false }),
    'offline',
  );
  assert.equal(
    connectionProblem({ ...base, error: 'Network request failed', online: undefined }),
    'offline',
  );
  // An established connection that drops while online is the service.
  assert.equal(
    connectionProblem({ ...base, connection: 'disconnected', error: '' }),
    'unreachable',
  );
  // A successful sync wins over a stale transport error.
  assert.equal(
    connectionProblem({ ...base, status: 'synced', error: 'Session unavailable.' }),
    undefined,
  );
  assert.equal(connectionProblem({ ...base, status: 'syncing', error: '' }), undefined);
  assert.deepEqual(connectionProblem({ ...base, error: 'Open a new invite to reconnect.' }), {
    message: 'Open a new invite to reconnect.',
  });
});

test('the reported startup state, synced with a stale session error, never shows Offline', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = harness(realistic);
  h.notice.update({
    scope: 'test-group:test-member',
    status: 'synced',
    error: 'Session unavailable. · changes remain saved on this device',
    pending: 0,
    retry: async () => {},
  });
  t.mock.timers.tick(120000);
  assert.deepEqual(h.messages(), []);
});

test('startup: hydration, identity restoration and a slow socket stay quiet', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = harness(realistic);
  const starting = { ...h.state, connection: 'connecting' };
  h.notice.update(starting);
  h.notice.update({ ...starting, error: 'Connecting to Gaute · saved changes will retry' });
  // Main-thread work at startup can delay every timer; nothing fires early.
  t.mock.timers.tick(15000);
  h.notice.update({ ...starting, error: '' });
  t.mock.timers.tick(4000);
  assert.deepEqual(h.messages(), []);
  h.notice.update({ ...h.state, status: 'synced', connection: 'connected' });
  t.mock.timers.tick(60000);
  assert.deepEqual(h.messages(), []);
});

test('a session failure that lasts is reported as a session problem, then clears on success', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = harness(realistic);
  const failed = {
    ...h.state,
    connection: 'connecting',
    error: 'Session unavailable. · changes remain saved on this device',
  };
  h.notice.update(failed);
  t.mock.timers.tick(3999);
  assert.deepEqual(h.messages(), []);
  t.mock.timers.tick(1);
  assert.deepEqual(h.messages(), [SESSION_MESSAGE]);
  assert.equal(h.shown[0].options.action.label, 'Retry');
  h.notice.update({ ...failed, status: 'synced', connection: 'connected', error: '' });
  assert.equal(h.dismissed.at(-1), 'group-connection');
});

test('a first connection that never arrives eventually says it is still trying', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = harness(realistic);
  h.notice.update({ ...h.state, connection: 'connecting' });
  t.mock.timers.tick(19999);
  assert.deepEqual(h.messages(), []);
  t.mock.timers.tick(1);
  assert.deepEqual(h.messages(), [CONNECTING_MESSAGE]);
  // A later failure changes the wording at once; it is already shown.
  h.notice.update({ ...h.state, connection: 'connecting', error: 'Unauthenticated' });
  assert.equal(h.messages().at(-1), SESSION_MESSAGE);
});

test('a dropped connection waits out its grace period and reconnection clears it', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = harness(realistic);
  h.notice.update({ ...h.state, status: 'synced', connection: 'connected' });
  h.notice.update({ ...h.state, status: 'offline', connection: 'disconnected' });
  t.mock.timers.tick(3000);
  h.notice.update({ ...h.state, status: 'synced', connection: 'connected' });
  t.mock.timers.tick(10000);
  assert.deepEqual(h.messages(), []);
  // A new drop gets a whole new grace period.
  h.notice.update({ ...h.state, status: 'offline', connection: 'disconnected', pending: 1 });
  t.mock.timers.tick(3999);
  assert.deepEqual(h.messages(), []);
  t.mock.timers.tick(1);
  assert.deepEqual(h.messages(), [UNREACHABLE_MESSAGE]);
  // The device then loses its network; the shown notice changes at once.
  h.notice.update({ ...h.state, pending: 1, online: false });
  assert.equal(h.messages().at(-1), OFFLINE_MESSAGE);
  h.notice.update({ ...h.state, status: 'synced', connection: 'connected', online: true });
  assert.equal(h.dismissed.at(-1), 'group-connection');
});

test('a genuine device outage still shows Offline with a working retry', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = harness(realistic);
  let calls = 0;
  h.notice.update({
    ...h.state,
    online: false,
    error: 'Connection unavailable · saved changes will retry',
    retry: async () => {
      calls++;
    },
  });
  t.mock.timers.tick(4000);
  assert.deepEqual(h.messages(), [OFFLINE_MESSAGE]);
  h.shown[0].options.action.onClick();
  assert.equal(calls, 1);
});

test('one connection toast updates without duplicates', () => {
  const h = harness();
  h.notice.update(h.state);
  h.notice.update({ ...h.state });
  h.notice.update({ ...h.state, pending: 2 });
  assert.equal(h.shown.length, 1);
  assert.equal(h.shown[0].options.duration, Infinity);
  assert.equal(h.shown[0].message, UNREACHABLE_MESSAGE);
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
  await settle();
  assert.equal(h.shown.at(-1)?.message, 'Network is unavailable');
  assert.ok(h.shown.at(-1)?.options.action);
});

test('a failed manual retry answers at once instead of waiting out the grace again', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = harness(realistic);
  const state = {
    ...h.state,
    error: 'Unauthenticated',
    retry: async () => {
      throw Error('Session unavailable. Your saved plans remain on this device.');
    },
  };
  h.notice.update(state);
  t.mock.timers.tick(4000);
  h.shown.at(-1)?.options.action.onClick();
  assert.equal(h.messages().at(-1), 'Reconnecting…');
  await settle();
  assert.equal(h.messages().at(-1), SESSION_MESSAGE);
  assert.ok(h.shown.at(-1)?.options.action);
  // A newer store state replaces the retry's failure.
  h.notice.update({ ...state, status: 'synced', connection: 'connected', error: '' });
  assert.equal(h.dismissed.at(-1), 'group-connection');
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
  await settle();
  assert.equal(h.shown.length, count);
  assert.equal(h.shown.at(-1)?.message, 'B requires recovery');
  h.notice.dispose();
  assert.equal(h.dismissed.at(-1), 'group-connection');
});

test('switching groups restarts the grace period and keeps actionable instructions', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = harness(realistic);
  h.notice.update({ ...h.state, error: 'Open a new invite to reconnect to this group.' });
  assert.deepEqual(h.messages(), ['Open a new invite to reconnect to this group.']);
  // An instruction is withdrawn while a transport problem is still in its grace.
  h.notice.update({ ...h.state, scope: 'group-b:member-b' });
  assert.equal(h.dismissed.at(-1), 'group-connection');
  t.mock.timers.tick(3999);
  assert.equal(h.messages().length, 1);
  h.notice.update({ ...h.state, scope: 'group-c:member-c' });
  t.mock.timers.tick(3999);
  assert.equal(h.messages().length, 1);
  t.mock.timers.tick(1);
  assert.equal(h.messages().at(-1), UNREACHABLE_MESSAGE);
  h.notice.dispose();
  t.mock.timers.tick(60000);
  assert.equal(h.messages().at(-1), UNREACHABLE_MESSAGE);
  assert.equal(h.messages().length, 2);
});
