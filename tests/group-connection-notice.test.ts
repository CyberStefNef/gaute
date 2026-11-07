import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import {
  createGroupConnectionToast,
  OFFLINE_MESSAGE,
  reconnectError,
  SESSION_MESSAGE,
  UNREACHABLE_MESSAGE,
} from '../src/lib/group-connection-toast';

const RETRY_CASES = [
  { name: 'restores the shared account before group synchronization', state: { status: 'active' } },
  {
    name: 'reports a session it could not restore as an account problem',
    state: { status: 'recovery-required', reason: 'session-ended' },
    message: SESSION_MESSAGE,
  },
  {
    name: 'reports an unreachable service while online, not an account problem',
    state: { status: 'unavailable', reason: 'connection' },
    message: UNREACHABLE_MESSAGE,
  },
  {
    name: 'reports a failed reconnection while the device is offline as Offline',
    state: { status: 'unavailable', reason: 'connection' },
    online: false,
    message: OFFLINE_MESSAGE,
  },
];
for (const { name, state, message, online = true } of RETRY_CASES)
  test(`the actual toast retry ${name}`, async () => {
    const calls: string[] = [];
    const toasts: any[] = [];
    const subscriptions: unknown[] = [];
    const toast: any = (message: string, options: any) => toasts.push({ message, ...options });
    toast.dismiss = () => {};
    const mocks: Record<string, any> = {
      'zustand/react/shallow': { useShallow: (select: unknown) => select },
      react: {
        useMemo: (create: () => any) => create(),
        useEffect: (effect: () => any) => effect(),
        useSyncExternalStore: (subscribe: unknown, read: () => unknown) => {
          subscriptions.push(subscribe);
          return read();
        },
      },
      '@tanstack/react-query': {
        onlineManager: { subscribe: () => () => {}, isOnline: () => online },
      },
      '@/lib/store': {
        useStore: () => ({
          shared: true,
          currentMemberId: 'owned-member',
          sharedStatus: 'offline',
          sharedConnection: 'disconnected',
          sharedError: '',
          pendingChanges: 0,
          syncShared: async () => {
            calls.push('sync');
          },
        }),
      },
      '@/lib/social-context': {
        useSocial: () => ({
          reconnect: async () => {
            calls.push('connect');
            return state;
          },
        }),
      },
      '@/lib/language': { useTranslation: () => ({ t: (text: string) => text }) },
      '@/lib/group-connection-toast': {
        createGroupConnectionToast: (port: never, t: never) =>
          createGroupConnectionToast(port, t, { graceMs: 0, connectingPatienceMs: 0 }),
        reconnectError,
      },
      './ui/sonner': { toast },
    };
    const code = transformSync(readFileSync('src/components/group-connection-notice.tsx', 'utf8'), {
      loader: 'tsx',
      format: 'cjs',
    }).code;
    const module: any = { exports: {} };
    new Function('require', 'module', 'exports', code)(
      (key: string) => {
        assert.ok(key in mocks, key);
        return mocks[key];
      },
      module,
      module.exports,
    );
    module.exports.GroupConnectionNotice();
    module.exports.GroupConnectionNotice();
    assert.equal(subscriptions[0], subscriptions[1], 'the online subscription is stable');
    toasts[0].action.onClick();
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(calls, message ? ['connect'] : ['connect', 'sync']);
    if (message) assert.equal(toasts.at(-1).message, message);
  });

test('a brief disconnect stays quiet and a lasting device outage still shows Offline', async () => {
  const shown: string[] = [];
  const notices = createGroupConnectionToast(
    { show: (message) => shown.push(message), dismiss: () => {} },
    (text) => text,
    { graceMs: 10, connectingPatienceMs: 10 },
  );
  const notice = { scope: 'group', error: '', pending: 0, retry: async () => {} };
  notices.update({ ...notice, status: 'offline', connection: 'disconnected', online: false });
  notices.update({ ...notice, status: 'synced', connection: 'connected', online: true });
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.deepEqual(shown, []);
  notices.update({ ...notice, status: 'offline', connection: 'disconnected', online: false });
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.deepEqual(shown, [OFFLINE_MESSAGE]);
  notices.dispose();
});
