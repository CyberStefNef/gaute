import * as SQLite from 'expo-sqlite';
import { SQLiteStorage } from 'expo-sqlite/kv-store';
import * as SecureStore from 'expo-secure-store';
import { createCredentialStorage, isCredentialState } from './credential-storage';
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
async function readRaw(key: string): Promise<unknown> {
  await initialize();
  const value = await storage.getItem(key);
  return value === null ? null : JSON.parse(value);
}
async function writeRaw(key: string, value: unknown) {
  await initialize();
  await storage.setItem(key, JSON.stringify(value));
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
  unique: () =>
    Date.now().toString(36) +
    '.' +
    Math.random().toString(36).slice(2) +
    Math.random().toString(36).slice(2),
});
export async function readState<T>(key: string): Promise<T | null> {
  return isCredentialState(key) ? credentials.read<T>(key) : ((await readRaw(key)) as T | null);
}
export async function writeState(key: string, value: unknown) {
  if (isCredentialState(key)) await credentials.write(key, value);
  else await writeRaw(key, value);
}
