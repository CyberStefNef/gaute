import { createStore, get, set } from 'idb-keyval';

const catalogueStore = createStore('gaute-catalogue', 'cache');

export async function readState<T>(key: string): Promise<T | null> {
  if (key === 'catalogue') return (await get<T>(key, catalogueStore)) ?? null;
  const saved = localStorage.getItem('pils:' + key);
  return saved ? JSON.parse(saved) : null;
}

export async function writeState(key: string, value: unknown): Promise<void> {
  if (key === 'catalogue') await set(key, value, catalogueStore);
  else localStorage.setItem('pils:' + key, JSON.stringify(value));
}
