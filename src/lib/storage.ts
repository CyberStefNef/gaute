import * as SQLite from 'expo-sqlite';
import * as SecureStore from 'expo-secure-store';
import { createCredentialStorage, isCredentialState } from './credential-storage';
let opened: Promise<SQLite.SQLiteDatabase> | undefined;
async function database() {
  if (!opened)
    opened = (async () => {
      const db = await SQLite.openDatabaseAsync('pils-oslo.sqlite');
      await db.execAsync(
        'PRAGMA journal_mode=WAL; PRAGMA secure_delete=ON; CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, value TEXT NOT NULL);',
      );
      return db;
    })();
  return opened;
}
async function readRaw(key: string): Promise<unknown> {
  const db = await database();
  const row = await db.getFirstAsync<{ value: string }>('SELECT value FROM state WHERE key=?', key);
  return row ? JSON.parse(row.value) : null;
}
async function writeRaw(key: string, value: unknown) {
  const db = await database();
  await db.runAsync(
    'INSERT OR REPLACE INTO state(key,value) VALUES(?,?)',
    key,
    JSON.stringify(value),
  );
}
const credentials = createCredentialStorage({
  readRaw,
  writeRaw,
  // Remove overwritten legacy credentials from SQLite's write-ahead log too.
  afterMigration: async () => {
    const db = await database();
    await db.execAsync('PRAGMA wal_checkpoint(TRUNCATE);');
  },
  readSecret: (key) => SecureStore.getItemAsync(key),
  writeSecret: (key, value) =>
    SecureStore.setItemAsync(key, value, {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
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
