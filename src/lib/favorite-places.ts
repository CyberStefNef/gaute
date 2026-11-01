import { identityStorageLock } from './identity-storage-lock';
import { canonicalVenueId } from './venue-id';
export function favoritePlaces(value: unknown): string[] {
  if (value === null || value === undefined) return [];
  if (
    !Array.isArray(value) ||
    value.length > 500 ||
    value.some(
      (id) => typeof id !== 'string' || !id || id.length > 200 || /[\u0000-\u001f]/.test(id),
    )
  )
    throw Error('Saved places need storage recovery.');
  return [...new Set(value.map((id) => canonicalVenueId(id)))].sort();
}
const refreshers = new Map<string, Set<() => void>>();
export function favoritePlacesStore(io: {
  key?: string;
  lock?: <T>(key: string, work: () => Promise<T>) => Promise<T>;
  read: () => Promise<unknown>;
  write: (value: string[]) => Promise<void>;
}) {
  let state = { ready: false, places: [] as string[], error: '' },
    loading: Promise<void> | undefined,
    pending = Promise.resolve();
  const listeners = new Set<() => void>();
  const key = io.key ?? 'favoritePlaces';
  const peers = refreshers.get(key) ?? new Set<() => void>();
  refreshers.set(key, peers);
  const emit = (patch: Partial<typeof state>) => {
    state = { ...state, ...patch };
    for (const fn of listeners) fn();
  };
  const load = () =>
    (loading ??= io
      .read()
      .then((value) => emit({ ready: true, places: favoritePlaces(value), error: '' }))
      .catch((error) => {
        emit({ error: error.message });
        throw error;
      }));
  const refresh = async () => {
    await pending.catch(() => {});
    const places = favoritePlaces(await io.read());
    emit({ ready: true, places, error: '' });
  };
  const onChange = () => {
    void refresh().catch((error) => emit({ error: error.message }));
  };
  function change(update: (places: string[]) => string[]) {
    const result = pending
      .catch(() => {})
      .then(async () => {
        await load();
        await (io.lock ?? identityStorageLock)(key, async () => {
          const next = favoritePlaces(update(favoritePlaces(await io.read())));
          await io.write(next);
          if (JSON.stringify(favoritePlaces(await io.read())) !== JSON.stringify(next))
            throw Error('Saved places could not be verified.');
          emit({ places: next, error: '' });
        });
        for (const peer of peers) if (peer !== onChange) peer();
      })
      .catch((error) => {
        emit({ error: error.message });
        throw error;
      });
    pending = result;
    return result;
  }
  return {
    load,
    refresh,
    subscribe: (fn: () => void) => {
      listeners.add(fn);
      peers.add(onChange);
      return () => {
        listeners.delete(fn);
        if (!listeners.size) peers.delete(onChange);
      };
    },
    getSnapshot: () => state,
    replace: (places: string[]) => change(() => places),
    toggle: (value: string) => {
      const id = canonicalVenueId(value);
      return change((places) =>
        places.includes(id) ? places.filter((value) => value !== id) : [...places, id],
      );
    },
    flush: async () => {
      await load();
      await pending;
    },
  };
}
