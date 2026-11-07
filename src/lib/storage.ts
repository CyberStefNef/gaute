import { uniqueId } from './unique-id';
import * as SQLite from 'expo-sqlite';
import { SQLiteStorage } from 'expo-sqlite/kv-store';
import * as SecureStore from 'expo-secure-store';
import { createCredentialStorage, isCredentialState } from './credential-storage';
import { encodeJsonInBackground, parseJsonInBackground } from './cooperative-json';
const storage = new SQLiteStorage('pils-oslo.sqlite');
let initialized: Promise<void> | undefined;
async function initialize() {
  if (!initialized)
    initialized = (async () => {
      const db = await SQLite.openDatabaseAsync('pils-oslo.sqlite');
      await db.execAsync('PRAGMA journal_mode=WAL; PRAGMA secure_delete=ON;');
      // One schema upgrade preserves existing plans and SecureStore references.
      // After renaming, Expo owns the table and all key-value operations.
      if (
        await db.getFirstAsync("SELECT name FROM sqlite_master WHERE type='table' AND name='state'")
      )
        await db.execAsync('ALTER TABLE state RENAME TO storage;');
    })();
  await initialized;
}
// Price packets are large: parse and encode them cooperatively.
const isCatalogueKey = (key: string) => key === 'catalogue' || key.startsWith('catalogue:');
async function readRaw(key: string): Promise<unknown> {
  await initialize();
  const value = await storage.getItem(key);
  return value === null
    ? null
    : isCatalogueKey(key)
      ? parseJsonInBackground(value)
      : JSON.parse(value);
}
async function writeRaw(key: string, value: unknown) {
  await initialize();
  const encoded =
    isCatalogueKey(key) && value
      ? await encodeJsonInBackground(value as Record<string, unknown>)
      : JSON.stringify(value);
  await storage.setItem(key, encoded);
}
const credentials = createCredentialStorage({
  readRaw,
  writeRaw,
  readSecret: (key) => SecureStore.getItemAsync(key),
  writeSecret: (key, value) =>
    SecureStore.setItemAsync(key, value, {
      // Stay foreground-only, while allowing encrypted backups to restore group
      // access alongside the SQLite snapshots on a replacement iPhone.
      keychainAccessible: SecureStore.WHEN_UNLOCKED,
    }),
  deleteSecret: (key) => SecureStore.deleteItemAsync(key),
  unique: () => uniqueId(),
});
export async function readState<T>(key: string): Promise<T | null> {
  return isCredentialState(key) ? credentials.read<T>(key) : ((await readRaw(key)) as T | null);
}
export async function writeState(key: string, value: unknown) {
  if (isCredentialState(key)) await credentials.write(key, value);
  else await writeRaw(key, value);
}

export async function replaceRememberedGroups(value: unknown) {
  await writeState('convexGroupIdentities', value);
}

export async function persistSharedSession(
  session: import('./shared-protocol').SharedSession | null,
  _changes: import('./shared-session-state').SessionChanges,
) {
  await writeState('convexSession', session);
  return session;
}
