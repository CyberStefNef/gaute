import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import * as policy from '../src/lib/notification-policy';

const code = transformSync(readFileSync('src/lib/notifications.ts', 'utf8'), {
  loader: 'ts',
  format: 'cjs',
}).code;
function adapter(sdk: Record<string, unknown>) {
  const mod = {
    exports: {} as {
      pushToken: (prompt: boolean, deviceToken?: unknown) => Promise<string | null>;
    },
  };
  new Function('require', 'module', 'exports', code)(
    (id: string) => {
      if (id === 'react-native')
        return { Platform: { OS: 'android' }, AppState: { currentState: 'background' } };
      if (id === 'expo-constants')
        return { expoConfig: { extra: { eas: { projectId: 'sdk-fixture-project' } } } };
      if (id === './notification-policy') return policy;
      if (id === 'expo-notifications')
        return {
          setNotificationHandler() {},
          AndroidImportance: { HIGH: 4 },
          IosAuthorizationStatus: { PROVISIONAL: 3 },
          ...sdk,
        };
      throw Error(`Unexpected notification adapter import ${id}`);
    },
    mod,
    mod.exports,
  );
  return mod.exports;
}

test('notification adapter restart reads an OS grant even when the permission response was lost', async () => {
  let granted = false;
  let prompts = 0;
  let channels = 0;
  const sdk = {
    setNotificationChannelAsync: async () => {
      channels++;
    },
    getPermissionsAsync: async () => ({ granted, canAskAgain: !granted }),
    requestPermissionsAsync: async () => {
      prompts++;
      granted = true;
      throw Error('Injected permission response loss');
    },
    getExpoPushTokenAsync: async ({ projectId }: { projectId: string }) => {
      assert.equal(projectId, 'sdk-fixture-project');
      return { data: 'ExpoPushToken[aaaaaaaaaaaaaaaaaaaaaa]' };
    },
  };
  await assert.rejects(adapter(sdk).pushToken(true), /response loss/);
  const recreated = adapter(sdk);
  assert.equal(await recreated.pushToken(false), 'ExpoPushToken[aaaaaaaaaaaaaaaaaaaaaa]');
  assert.equal(prompts, 1);
  assert.equal(channels, 4, 'Both Android channels exist on every lookup');
});

test('notification token lookup retries a failed provider response and a recreated adapter reads rotation without another permission request', async () => {
  let attempts = 0;
  let prompts = 0;
  let token = 'ExpoPushToken[aaaaaaaaaaaaaaaaaaaaaa]';
  const sdk = {
    setNotificationChannelAsync: async () => {},
    getPermissionsAsync: async () => ({ granted: true, canAskAgain: false }),
    requestPermissionsAsync: async () => {
      prompts++;
      throw Error('Already permitted');
    },
    getExpoPushTokenAsync: async ({ devicePushToken }: { devicePushToken?: unknown }) => {
      attempts++;
      if (attempts === 1) throw Error('Injected provider response loss');
      if (devicePushToken)
        assert.deepEqual(devicePushToken, { type: 'android', data: 'rotated-native-token' });
      return { data: token };
    },
  };
  const first = adapter(sdk);
  await assert.rejects(first.pushToken(false), /provider response loss/);
  assert.equal(await first.pushToken(false), token);
  token = 'ExpoPushToken[bbbbbbbbbbbbbbbbbbbbbb]';
  assert.equal(
    await adapter(sdk).pushToken(false, { type: 'android', data: 'rotated-native-token' }),
    token,
  );
  assert.equal(attempts, 3);
  assert.equal(prompts, 0);
});
