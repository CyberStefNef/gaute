import { validatePrivateSync, type PrivateSyncState } from './private-sync-state';

type Entry = { id: string; savedAt: number; data?: PrivateSyncState };
export type PrivateRecoveryIndex = { version: 1; entries: Entry[] };
type IO = {
  read: <T>(key: string) => Promise<T | null>;
  write: (key: string, value: unknown) => Promise<void>;
  lock: <T>(key: string, work: () => Promise<T>) => Promise<T>;
};
export const privateRecoveryVersionKey = (key: string, id: string) =>
  `${key}:recoveryVersion:${id}`;

export async function readPrivateRecoveryVersions(key: string, read: IO['read']) {
  const index = await read<PrivateRecoveryIndex>(key + ':recoveryVersions');
  if (index && (index.version !== 1 || !Array.isArray(index.entries)))
    throw Error('Saved local recovery versions need review.');
  const versions = [];
  for (const entry of index?.entries ?? []) {
    if (!/^[a-z0-9_]+$/.test(entry.id)) throw Error('Invalid local recovery version.');
    const data = entry.data ?? (await read(privateRecoveryVersionKey(key, entry.id)));
    if (!data) throw Error('A saved local recovery version is missing.');
    versions.push({ ...entry, data: await validatePrivateSync(data) });
  }
  return versions;
}

// The checkpoint is a cache. Immutable versions and their verified index commit
// first, and completion only names one version; it never deletes a snapshot.
export function privateRecoveryVersions(key: string, io: IO) {
  let selected: string | undefined;
  async function verified(target: string, value: unknown) {
    await io.write(target, value);
    if (JSON.stringify(await io.read(target)) !== JSON.stringify(value))
      throw Error('Local synchronization recovery could not be saved. Keep this device open.');
  }
  async function publish(data: PrivateSyncState) {
    return io.lock(key + ':recoveryVersions', async () => {
      const versions = await readPrivateRecoveryVersions(key, io.read);
      const last = versions.at(-1);
      const complete = await io.read<{ id: string }>(key + ':recoveryComplete');
      if (last && complete?.id !== last.id && JSON.stringify(last.data) === JSON.stringify(data))
        return last.id;
      const id = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}_${Math.random().toString(36).slice(2)}`;
      // Publish the complete immutable entry and its inventory in one atomic
      // key write. A failed inventory write cannot leave orphan private data
      // which a later deletion would be unable to enumerate.
      await verified(key + ':recoveryVersions', {
        version: 1,
        entries: [...versions, { id, savedAt: Date.now(), data }],
      });
      return id;
    });
  }
  return {
    async read() {
      const versions = await readPrivateRecoveryVersions(key, io.read);
      const last = versions.at(-1);
      if (last) {
        selected = last.id;
        const complete = await io.read<{ id: string }>(key + ':recoveryComplete');
        return complete?.id === last.id ? null : last.data;
      }
      const legacy = await io.read(key + ':recovery');
      if (!legacy) return null;
      const data = await validatePrivateSync(legacy);
      selected = await publish(data);
      return data;
    },
    async write(data: PrivateSyncState) {
      selected = await publish(data);
      await verified(key + ':recovery', data);
    },
    async complete() {
      if (!selected) throw Error('The local recovery version could not be finalized.');
      const id = selected;
      await io.lock(key + ':recoveryVersions', async () => {
        await verified(key + ':recoveryComplete', { id });
      });
    },
  };
}
