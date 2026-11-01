import type { PrivateSyncState } from './private-sync-state';
import {
  coordinatePrivateLocalEdit,
  privateLocalStorageConfigured,
  type PrivateLocalBasis,
  flushPrivateLocalEdits,
} from './private-local-coordination';

// A cloud apply may await disk writes. Preserve user actions made during that
// interval by executing them afterwards, rather than overwriting those actions.
let applying = false;
let edits: (() => void | Promise<void>)[] = [];
export type PrivateLocalProjection = (value: PrivateSyncState) => PrivateSyncState;
type Completion = { resolve: () => void; reject: (error: unknown) => void };
type CapturedEdit = {
  work: () => void | Promise<void>;
  project: PrivateLocalProjection;
  completion?: Completion;
};
let preparing:
  | { key: string; owner: symbol; phase: 'capture' | 'recovery'; edits: CapturedEdit[] }
  | undefined;
type Recovery = {
  key: string;
  owner: symbol;
  data: PrivateSyncState;
  generation: number;
  persisted: number;
  tail: Promise<void>;
  write: (value: PrivateSyncState) => Promise<void>;
  complete: () => Promise<void>;
  pending: Completion[];
};
let recovery: Recovery | undefined;
export async function flushPrivateLocalRecovery() {
  await flushPrivateLocalEdits();
  if (preparing) throw Error('Wait for local synchronization recovery before restarting.');
  if (!recovery) return;
  const target = recovery;
  let tail: Promise<void>;
  do {
    tail = target.tail;
    await tail;
  } while (tail !== target.tail);
}
export const hasPrivateLocalEdits = () =>
  edits.length > 0 || (preparing?.edits.length ?? 0) > 0 || (recovery?.generation ?? 0) > 0;
export class PrivateLocalEditConflict extends Error {
  constructor() {
    super('This device changed during synchronization. Review both versions.');
  }
}
function save(target: Recovery) {
  const generation = target.generation;
  const data = structuredClone(target.data);
  target.tail = target.tail
    .catch(() => {})
    .then(async () => {
      await target.write(data);
      target.persisted = generation;
    });
  // Void setters cannot report disk errors. Keep the snapshot and retry it at
  // the next recovery boundary; never unblock replacement after a failed save.
  void target.tail.catch(() => {});
}
function projectEdit(project?: PrivateLocalProjection) {
  if (!recovery) return false;
  if (!project) throw Error('This local action needs a recoverable synchronization intent.');
  recovery.data = structuredClone(project(structuredClone(recovery.data)));
  recovery.generation++;
  save(recovery);
  return true;
}
export function privateLocalEdit(
  work: (value?: PrivateSyncState) => void | Promise<void>,
  project?: PrivateLocalProjection,
  basis?: PrivateLocalBasis,
) {
  if (preparing) {
    if (!project) throw Error('This local action needs a recoverable synchronization intent.');
    preparing.edits.push({ work, project });
    return;
  }
  if (projectEdit(project)) return;
  if (applying) edits.push(work);
  else if (privateLocalStorageConfigured() && project)
    void coordinatePrivateLocalEdit(work, project, basis);
  else work();
}
export function privateLocalEditAsync(
  work: (value?: PrivateSyncState) => Promise<void>,
  project?: PrivateLocalProjection,
  basis?: PrivateLocalBasis,
): Promise<void> {
  try {
    if (preparing) {
      if (!project) throw Error('This local action needs a recoverable synchronization intent.');
      return new Promise((resolve, reject) => {
        preparing!.edits.push({ work, project, completion: { resolve, reject } });
      });
    }
    if (projectEdit(project))
      return new Promise((resolve, reject) => recovery!.pending.push({ resolve, reject }));
  } catch (error) {
    return Promise.reject(error);
  }
  if (!applying)
    return privateLocalStorageConfigured() && project
      ? coordinatePrivateLocalEdit(work, project, basis)
      : work();
  return new Promise((resolve, reject) => {
    edits.push(async () => {
      try {
        await work();
        resolve();
      } catch (error) {
        reject(error);
      }
    });
  });
}

async function replayCaptured(captured: CapturedEdit[]) {
  await applyPrivateLocal(async () => {
    for (const edit of captured)
      edits.push(async () => {
        try {
          await edit.work();
          edit.completion?.resolve();
        } catch (failure) {
          edit.completion?.reject(failure);
          if (!edit.completion) throw failure;
        }
      });
  });
}
export async function applyPrivateLocal<T>(work: () => Promise<T>): Promise<T> {
  if (applying || recovery || preparing)
    throw Error('Another private profile update is still applying.');
  applying = true;
  try {
    return await work();
  } finally {
    const failures: unknown[] = [];
    try {
      while (edits.length) {
        const pending = edits;
        edits = [];
        for (const edit of pending) {
          try {
            await edit();
          } catch (error) {
            failures.push(error);
          }
        }
      }
    } finally {
      applying = false;
    }
    if (failures.length)
      throw new Error('A queued local edit needs review. Other edits were retained.');
  }
}

// A write-ahead snapshot is also the FIFO action log: reducers always target the
// original device version, even if a partially installed cloud plan is empty.
// Keep it active after a failed restore so subsequent edits target that same
// version. The disk record is sufficient to resume without any old callbacks.
export function privateLocalRecovery(
  key: string,
  io: {
    read: () => Promise<PrivateSyncState | null>;
    write: (value: PrivateSyncState) => Promise<void>;
    complete: () => Promise<void>;
  },
) {
  const owner = Symbol(key);
  function activate(data: PrivateSyncState, persisted: boolean) {
    if (applying || (recovery && recovery.key !== key))
      throw Error('Another private profile update needs recovery first.');
    recovery ??= {
      key,
      owner,
      data: structuredClone(data),
      generation: 0,
      persisted: persisted ? 0 : -1,
      tail: Promise.resolve(),
      write: io.write,
      complete: io.complete,
      pending: [],
    };
    recovery.write = io.write;
    recovery.complete = io.complete;
    recovery.owner = owner;
    return recovery;
  }
  async function checkpoint(target: Recovery) {
    await target.tail.catch(() => {});
    while (target.persisted !== target.generation) {
      save(target);
      await target.tail;
    }
    return { generation: target.generation, data: structuredClone(target.data) };
  }
  async function clear(target: Recovery, generation: number) {
    // Serialize finalization with incoming edits. Completion names an immutable
    // version; it never deletes the durable record or any edited branch.
    target.tail = target.tail
      .catch(() => {})
      .then(async () => {
        target.persisted = -1;
        await target.complete();
      });
    await target.tail;
    if (target.generation !== generation) return false;
    if (recovery === target) recovery = undefined;
    for (const pending of target.pending) pending.resolve();
    return true;
  }
  async function restore(target: Recovery, replace: (data: PrivateSyncState) => Promise<void>) {
    for (;;) {
      const { generation, data } = await checkpoint(target);
      await replace(data);
      if (target.generation === generation && (await clear(target, generation))) return;
    }
  }
  function transfer(target: Recovery, captured: CapturedEdit[]) {
    for (const edit of captured) {
      projectEdit(edit.project);
      if (edit.completion) target.pending.push(edit.completion);
    }
  }
  async function prepare() {
    if (recovery?.key === key) return activate(recovery.data, true);
    if (
      applying ||
      recovery ||
      (preparing && (preparing.key !== key || preparing.phase !== 'recovery'))
    )
      throw Error('Another private profile update needs recovery first.');
    // Install the edit barrier before awaiting the read. If reading fails, keep
    // the intents here until a retry can find their original target; do not run
    // them against a possibly partial cloud install.
    const pending = (preparing ??= { key, owner, phase: 'recovery', edits: [] });
    pending.owner = owner;
    const data = await io.read();
    preparing = undefined;
    if (!data) {
      await replayCaptured(pending.edits);
      return undefined;
    }
    const target = activate(data, true);
    transfer(target, pending.edits);
    return target;
  }
  return {
    async prepare() {
      await prepare();
    },
    async recover(replace: (data: PrivateSyncState) => Promise<void>) {
      const target = await prepare();
      if (!target) return false;
      await restore(target, replace);
      return true;
    },
    async apply(
      original: PrivateSyncState | (() => Promise<PrivateSyncState>),
      work: () => Promise<void>,
      replace: (data: PrivateSyncState) => Promise<void>,
    ) {
      if (recovery || applying || preparing)
        throw Error('Finish the interrupted local synchronization first.');
      const captured: CapturedEdit[] = [];
      let data: PrivateSyncState;
      if (typeof original === 'function') {
        preparing = { key, owner, phase: 'capture', edits: captured };
        try {
          data = await original();
        } catch (error) {
          // No cloud writes have started. Replay onto the untouched local state
          // if capture itself failed, keeping the legacy FIFO drain semantics.
          preparing = undefined;
          await replayCaptured(captured);
          throw error;
        } finally {
          preparing = undefined;
        }
      } else data = original;
      const target = activate(data, false);
      try {
        transfer(target, captured);
        await checkpoint(target);
        if (target.generation) throw new PrivateLocalEditConflict();
        await work();
        if (target.generation || !(await clear(target, 0))) throw new PrivateLocalEditConflict();
      } catch (error) {
        await restore(target, replace);
        if (target.generation) throw new PrivateLocalEditConflict();
        throw error;
      }
    },
    async release() {
      if (preparing?.owner === owner && preparing.phase === 'recovery') await prepare();
      if (recovery?.owner !== owner) return;
      const target = recovery;
      let generation: number;
      do {
        ({ generation } = await checkpoint(target));
      } while (generation !== target.generation);
      if (recovery !== target || target.owner !== owner) return;
      recovery = undefined;
      for (const pending of target.pending)
        pending.reject(Error('Your local edit is saved and needs synchronization recovery.'));
    },
  };
}
export const privateLocalLock = (origin: string) => `private-local:${new URL(origin).origin}`;
