import type { SharedSession } from '../src/lib/shared-protocol';

type BrowserStorage = typeof import('../src/lib/storage.web');

/**
 * Save an existing browser group session through the production storage API,
 * then make every storage call wait for it, so fixtures can stay synchronous.
 */
export function seededBrowserStorage(
  storage: BrowserStorage,
  session: SharedSession | null,
): BrowserStorage {
  const seeded = session
    ? storage.persistSharedSession(session, { added: [], accepted: [], forgotten: [] })
    : Promise.resolve(null);
  return new Proxy(storage, {
    get(target, key: keyof BrowserStorage) {
      const value = target[key];
      if (typeof value !== 'function') return value;
      return async (...args: unknown[]) => {
        await seeded;
        return (value as (...input: unknown[]) => unknown)(...args);
      };
    },
  });
}
