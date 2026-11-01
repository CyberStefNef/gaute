import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { createCredentialStorage, isCredentialState } from '../src/lib/credential-storage';
import * as notificationPolicy from '../src/lib/notification-policy';
import * as cooperativeJson from '../src/lib/cooperative-json';

function load(file: string, mocks: Record<string, unknown>) {
  const module = { exports: {} as any };
  const source = transformSync(readFileSync(file, 'utf8'), { loader: 'tsx', format: 'cjs' }).code;
  vm.runInNewContext(source, {
    module,
    exports: module.exports,
    require: (name: string) => {
      assert.ok(name in mocks, 'Unexpected import: ' + name);
      return mocks[name];
    },
  });
  return module.exports;
}

test('native connectivity events beat a stale initial request and stop after cleanup', async () => {
  let install!: (setOnline: (online: boolean) => void) => () => void;
  let event!: (state: object) => void;
  let initial!: (state: object) => void;
  let removed = false;
  load('src/lib/query-provider.tsx', {
    react: {},
    'react/jsx-runtime': {},
    'react-native': { Platform: { OS: 'android' } },
    '@tanstack/react-query': {
      onlineManager: { setEventListener: (fn: typeof install) => (install = fn) },
    },
    'expo-network': {
      addNetworkStateListener: (fn: typeof event) => {
        event = fn;
        return { remove: () => (removed = true) };
      },
      getNetworkStateAsync: () => new Promise((resolve) => (initial = resolve)),
    },
  });
  const states: boolean[] = [];
  const cleanup = install((online) => states.push(online));
  event({ isConnected: false });
  initial({ isConnected: true, isInternetReachable: true });
  await Promise.resolve();
  assert.deepEqual(states, [false]);
  event({ isConnected: true, isInternetReachable: false });
  event({ isConnected: true, isInternetReachable: true });
  assert.deepEqual(states, [false, false, true]);
  cleanup();
  event({ isConnected: false });
  assert.equal(removed, true);
  assert.deepEqual(states, [false, false, true]);
});

test('rotated push tokens are exchanged directly without requesting another native token', async () => {
  let tokenChanged!: (token: object) => void;
  let request: any;
  let removed = false;
  const api = load('src/lib/notifications.ts', {
    './notification-policy': notificationPolicy,
    'react-native': { Platform: { OS: 'android' } },
    'expo-constants': { expoConfig: { extra: { eas: { projectId: 'gaute-project' } } } },
    'expo-notifications': {
      setNotificationHandler() {},
      setNotificationChannelAsync: async () => {},
      AndroidImportance: { HIGH: 4 },
      getPermissionsAsync: async () => ({ granted: true }),
      getExpoPushTokenAsync: async (options: any) => {
        request = options;
        return { data: 'ExponentPushToken[new]' };
      },
      addPushTokenListener: (fn: typeof tokenChanged) => {
        tokenChanged = fn;
        return { remove: () => (removed = true) };
      },
    },
  });
  const rotated = { type: 'android', data: 'rotated-token' };
  let refreshed: Promise<unknown> | undefined;
  const stop = api.observePushTokenChanges(
    (token: object) => (refreshed = api.pushToken(false, token)),
  );
  tokenChanged(rotated);
  assert.equal(await refreshed, 'ExponentPushToken[new]');
  assert.equal(request.devicePushToken, rotated);
  assert.equal(request.projectId, 'gaute-project');
  stop();
  assert.equal(removed, true);
});

test('native push permissions skip repeated prompts after denial and accept provisional iOS access', async () => {
  let requested = 0;
  let permission = { granted: false, canAskAgain: false, ios: { status: 1 } };
  let behavior!: (notification: unknown) => Promise<any>;
  const appState = { currentState: 'active' };
  const api = load('src/lib/notifications.ts', {
    './notification-policy': notificationPolicy,
    'react-native': { Platform: { OS: 'ios' }, AppState: appState },
    'expo-constants': { expoConfig: { extra: { eas: { projectId: 'gaute-project' } } } },
    'expo-notifications': {
      setNotificationHandler: (handler: any) => {
        behavior = handler.handleNotification;
      },
      IosAuthorizationStatus: { PROVISIONAL: 3 },
      getPermissionsAsync: async () => permission,
      requestPermissionsAsync: async () => {
        requested++;
        return permission;
      },
      getExpoPushTokenAsync: async () => ({ data: 'ExponentPushToken[test]' }),
    },
  });
  assert.equal(await api.pushToken(false), null);
  await assert.rejects(api.pushToken(true), (error: any) => error.settingsRequired === true);
  assert.equal(requested, 0);
  assert.equal(await api.notificationSettingsRequired(), true);
  permission = { ...permission, canAskAgain: true };
  await assert.rejects(api.pushToken(true), (error: any) => error.settingsRequired === false);
  assert.equal(requested, 1);
  permission = { ...permission, ios: { status: 3 } };
  assert.equal(await api.pushToken(false), 'ExponentPushToken[test]');
  assert.equal(await api.notificationSettingsRequired(), false);
  assert.equal(requested, 1);
  const group = 'a'.repeat(64);
  const stop = api.showNotificationGroup(group);
  const notification = { request: { content: { data: { groupId: group } } } };
  assert.equal((await behavior(notification)).shouldShowBanner, false);
  appState.currentState = 'background';
  assert.equal((await behavior(notification)).shouldShowBanner, true);
  appState.currentState = 'active';
  stop();
  assert.equal((await behavior(notification)).shouldShowBanner, true);
});

test('the SQLite store upgrade preserves offline plans and existing vault references across restarts', async (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('CREATE TABLE state (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL)');
  const vault = new Map<string, string>();
  const previous = createCredentialStorage({
    readRaw: async (key) => {
      const row = db.prepare('SELECT value FROM state WHERE key = ?').get(key);
      return row ? JSON.parse(row.value as string) : null;
    },
    writeRaw: async (key, value) => {
      db.prepare('INSERT OR REPLACE INTO state VALUES (?, ?)').run(key, JSON.stringify(value));
    },
    readSecret: async (key) => vault.get(key) ?? null,
    writeSecret: async (key, value) => {
      vault.set(key, value);
    },
    deleteSecret: async (key) => {
      vault.delete(key);
    },
    unique: () => 'existing-reference',
  });
  const session = {
    token: 'invite-secret',
    memberToken: 'member-secret',
    outbox: [{ type: 'drink', delta: 1 }],
  };
  await previous.write('convexSession', session);
  const mocks = {
    './unique-id': { uniqueId: () => 'test-unique-id' },
    'expo-sqlite': {
      openDatabaseAsync: async () => ({
        execAsync: async (sql: string) => {
          db.exec(sql);
        },
        getFirstAsync: async (sql: string) => db.prepare(sql).get(),
      }),
    },
    'expo-sqlite/kv-store': {
      SQLiteStorage: class {
        async getItem(key: string) {
          return db.prepare('SELECT value FROM storage WHERE key = ?').get(key)?.value ?? null;
        }
        async setItem(key: string, value: string) {
          db.prepare('INSERT OR REPLACE INTO storage VALUES (?, ?)').run(key, value);
        }
      },
    },
    'expo-secure-store': {
      getItemAsync: async (key: string) => vault.get(key) ?? null,
      setItemAsync: async (key: string, value: string) => {
        vault.set(key, value);
      },
      deleteItemAsync: async (key: string) => {
        vault.delete(key);
      },
    },
    './credential-storage': { createCredentialStorage, isCredentialState },
    './cooperative-json': cooperativeJson,
  };
  const upgraded = load('src/lib/storage.ts', mocks);
  assert.deepEqual(JSON.parse(JSON.stringify(await upgraded.readState('convexSession'))), session);
  await upgraded.writeState('tonight', { ids: ['one', 'two'] });
  const catalogue = {
    venues: [{ id: 'one', name: 'Øl 🍺', offers: [{ beer: 'Lager', price: 75 }] }],
    updatedAt: '2026-10-23T00:00:00Z',
  };
  await upgraded.writeState('catalogue', catalogue);
  const restarted = load('src/lib/storage.ts', mocks);
  assert.deepEqual(JSON.parse(JSON.stringify(await restarted.readState('tonight'))), {
    ids: ['one', 'two'],
  });
  assert.deepEqual(JSON.parse(JSON.stringify(await restarted.readState('convexSession'))), session);
  assert.deepEqual(await restarted.readState('catalogue'), catalogue);
  assert.equal(vault.size, 1);
  assert.ok(vault.has('gaute.credentials.existing-reference'));
  assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name = 'state'").get(), undefined);
  assert.equal(db.prepare('PRAGMA secure_delete').get()?.secure_delete, 1);
});
