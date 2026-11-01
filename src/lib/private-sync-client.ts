import {
  encodePrivateSync as encode,
  validatePrivateSync,
  type PrivateSyncState,
} from './private-sync-state';
import { ConvexError } from 'convex/values';
import { PrivateLocalEditConflict } from './private-local-edits';
type Cloud = { revision: number; data: PrivateSyncState | null; updatedAt: number | null };
export type SyncStatus = {
  enabled: boolean;
  busy: boolean;
  revision: number;
  conflict: boolean;
  error: string;
  lastSyncedAt: number | null;
};
type Saved = {
  version: 1;
  enabled: boolean;
  revision: number;
  baseline: string | null;
  conflict?: boolean;
  pending?: { operationId: string; revision: number; data: PrivateSyncState };
};
export function privateSyncClient(deps: {
  read: () => Promise<Saved | null>;
  write: (value: Saved) => Promise<void>;
  capture: () => Promise<PrivateSyncState>;
  apply: (value: PrivateSyncState) => Promise<void>;
  preserve: (value: PrivateSyncState) => Promise<void>;
  remote: () => Promise<Cloud>;
  upload: (pending: NonNullable<Saved['pending']>) => Promise<{ revision: number }>;
  lock: <T>(work: () => Promise<T>) => Promise<T>;
  unique: () => string;
  assertActive?: () => void;
  prepare?: () => Promise<void>;
  recover?: () => Promise<boolean>;
  release?: () => Promise<void>;
}) {
  let saved: Saved = { version: 1, enabled: false, revision: 0, baseline: null };
  let status: SyncStatus = {
    enabled: false,
    busy: false,
    revision: 0,
    conflict: false,
    error: '',
    lastSyncedAt: null,
  };
  let flight: Promise<void> | undefined;
  let retired = false;
  const assertActive = () => {
    if (retired) throw Error('This profile synchronization has stopped.');
    deps.assertActive?.();
  };
  const listeners = new Set<() => void>();
  const emit = (patch: Partial<SyncStatus>) => {
    status = { ...status, ...patch };
    for (const listener of listeners) listener();
  };
  async function persist(next: Saved) {
    assertActive();
    await deps.write(next);
    if (JSON.stringify(await deps.read()) !== JSON.stringify(next))
      throw Error('Synchronization state could not be saved. Your local version is preserved.');
    assertActive();
    saved = next;
    emit({ enabled: next.enabled, revision: next.revision });
  }
  async function run(choice?: 'local' | 'cloud') {
    await deps.lock(async () => {
      assertActive();
      saved = (await deps.read()) ?? { version: 1, enabled: false, revision: 0, baseline: null };
      assertActive();
      if (saved.version !== 1) throw Error('Saved synchronization state needs recovery.');
      // Finish interrupted local replacement before comparing snapshots or
      // delivering an upload. Equality with a partial cloud install is unsafe.
      if (await deps.recover?.()) {
        await persist({ ...saved, conflict: true });
        emit({ conflict: true, error: '' });
        return;
      }
      if (!saved.enabled) return;
      emit({ busy: true, enabled: true, error: '' });
      // Retry the exact operation before creating a new one. The provider may
      // have committed it even when the response or checkpoint write was lost.
      if (saved.pending) {
        if (!(await deliverPending(saved.pending))) return;
      }
      if (saved.conflict && !choice) {
        emit({ conflict: true });
        return;
      }
      const local = await validatePrivateSync(await deps.capture()),
        before = encode(local),
        cloud = await deps.remote();
      assertActive();
      if (!cloud.data) {
        if (!(await upload(local, cloud.revision))) return;
        emit({ conflict: false, lastSyncedAt: Date.now() });
        return;
      }
      const remote = encode(await validatePrivateSync(cloud.data));
      let baseline = saved.baseline;
      if (baseline !== null) {
        try {
          // Baselines are comparison receipts, never restoration inputs. An
          // older snapshot can reference a city retired from today's catalogue.
          baseline = encode(JSON.parse(baseline));
        } catch {
          // Preserve the prior opaque comparison for malformed legacy receipts.
        }
      }
      const dirty = baseline === null ? true : before !== baseline;
      const changed = cloud.revision !== saved.revision;
      if (before === remote) {
        await persist({ ...saved, conflict: false, baseline: before, revision: cloud.revision });
      } else if (choice === 'cloud' || (!dirty && changed)) {
        // Keep both snapshots until apply and the verified checkpoint finish.
        // A fresh capture guards local edits made while the request was in flight.
        if (encode(await deps.capture()) !== before)
          throw Error('This device changed during synchronization. Review again.');
        assertActive();
        // Even an ordinary storage failure (or process death) during apply must
        // leave a durable conflict, before any of the local targets change.
        await persist({ ...saved, conflict: true });
        emit({ conflict: true });
        try {
          await deps.apply(cloud.data);
        } catch (error) {
          if (!(error instanceof PrivateLocalEditConflict)) throw error;
          await persist({ ...saved, conflict: true });
          emit({ conflict: true, error: error.message });
          return;
        }
        assertActive();
        if (encode(await deps.capture()) !== remote)
          throw Error(
            'The restored settings could not be verified. Both versions remain available.',
          );
        await persist({ ...saved, conflict: false, baseline: remote, revision: cloud.revision });
      } else if (choice === 'local' || (!changed && saved.baseline !== null)) {
        if (choice === 'local') await deps.preserve(cloud.data);
        if (!(await upload(local, cloud.revision))) return;
      } else {
        await persist({ ...saved, conflict: true });
        emit({ conflict: true });
        return;
      }
      emit({ conflict: false, lastSyncedAt: Date.now() });
    });
  }
  async function upload(data: PrivateSyncState, revision: number) {
    const pending = { operationId: deps.unique(), revision, data };
    await persist({ ...saved, pending });
    return deliverPending(pending);
  }
  async function deliverPending(pending: NonNullable<Saved['pending']>) {
    assertActive();
    let result;
    try {
      result = await deps.upload(pending);
    } catch (error) {
      if (
        !(error instanceof ConvexError) ||
        typeof error.data !== 'object' ||
        error.data === null ||
        !('code' in error.data) ||
        error.data.code !== 'PRIVATE_SYNC_CONFLICT'
      )
        throw error;
      // The server checked the immutable receipt before rejecting the revision:
      // this operation definitively did not commit. Unknown network failures
      // still keep the exact pending operation for retry.
      assertActive();
      await deps.preserve(pending.data);
      await persist({ ...saved, pending: undefined, conflict: true });
      emit({ conflict: true, error: '' });
      return false;
    }
    assertActive();
    await persist({
      ...saved,
      pending: undefined,
      conflict: false,
      revision: result.revision,
      baseline: encode(pending.data),
    });
    return true;
  }
  const sync = (choice?: 'local' | 'cloud') => {
    if (!flight)
      flight = run(choice)
        .catch((error) => {
          if (!retired)
            emit({
              error: error instanceof Error ? error.message : 'Synchronization unavailable.',
            });
        })
        .finally(() => {
          flight = undefined;
          emit({ busy: false });
        });
    return flight;
  };
  return {
    getSnapshot: () => status,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async load() {
      await deps.lock(async () => {
        assertActive();
        // Prime recovery before exposing this coordinator to UI actions. This
        // loads the edit target but waits for store readiness before restoring.
        try {
          await deps.prepare?.();
        } catch (error) {
          emit({ error: error instanceof Error ? error.message : 'Local recovery unavailable.' });
        }
        const row = await deps.read();
        assertActive();
        if (row) {
          saved = row;
          emit({ enabled: row.enabled, revision: row.revision, conflict: Boolean(row.conflict) });
        }
      });
    },
    async enable() {
      await deps.lock(async () => {
        assertActive();
        await persist({ ...((await deps.read()) ?? saved), enabled: true });
      });
      await sync();
    },
    async disable() {
      await deps.lock(async () => {
        assertActive();
        const row = (await deps.read()) ?? saved;
        await persist({ ...row, enabled: false });
      });
    },
    sync,
    async stop() {
      retired = true;
      await flight;
      // Drain local restore/enable work as well as the ordinary sync flight.
      await deps.lock(async () => {
        await deps.release?.();
      });
    },
    async restoreLocal(value: PrivateSyncState) {
      if (flight) throw Error('Wait for synchronization before restoring a saved version.');
      await deps.lock(async () => {
        assertActive();
        const row = (await deps.read()) ?? saved;
        if (row.pending)
          throw Error('Retry the pending synchronization before restoring a saved version.');
        if (await deps.recover?.()) {
          await persist({ ...row, conflict: true });
          throw Error(
            'The interrupted local version was recovered. Review it before restoring another version.',
          );
        }
        await persist({ ...row, conflict: true });
        await deps.apply(await validatePrivateSync(value));
        assertActive();
      });
      emit({ conflict: true, error: '' });
    },
    async resolve(choice: 'local' | 'cloud') {
      if (!status.conflict || flight) return;
      await sync(choice);
    },
  };
}
export type PrivateSyncClient = ReturnType<typeof privateSyncClient>;
