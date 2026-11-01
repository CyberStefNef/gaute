import { resolveSocialNight } from './social-night';

export type PrivacyRestriction = {
  operationId: string;
  mode: 'tonight' | 'indefinite' | 'stop-intent';
  targetOperationId?: string;
  occurredAt: number;
  timeZone: string;
};
export type PrivacyQueueState = {
  ready: boolean;
  pending: readonly PrivacyRestriction[];
  saving: boolean;
  error: string;
};
type Options = {
  read: () => Promise<PrivacyRestriction[] | null>;
  write: (pending: readonly PrivacyRestriction[]) => Promise<void>;
  lock: <T>(work: () => Promise<T>) => Promise<T>;
  send: (input: PrivacyRestriction) => Promise<unknown>;
};
export function parsePrivacyRestrictions(input: unknown): PrivacyRestriction[] {
  const saved = (input ?? []) as PrivacyRestriction[];
  if (
    !Array.isArray(saved) ||
    saved.length > 100 ||
    saved.some(
      (row) =>
        !row ||
        typeof row.operationId !== 'string' ||
        row.operationId.length > 120 ||
        !Number.isSafeInteger(row.occurredAt) ||
        typeof row.timeZone !== 'string' ||
        !['tonight', 'indefinite', 'stop-intent'].includes(row.mode) ||
        (row.mode === 'stop-intent' &&
          (typeof row.targetOperationId !== 'string' ||
            !row.targetOperationId ||
            row.targetOperationId.length > 80)),
    )
  )
    throw Error('Saved privacy changes need recovery before sharing.');
  for (const row of saved) resolveSocialNight(row.occurredAt, row.timeZone);
  return saved;
}
export function createPrivacyQueue(options: Options) {
  let state: PrivacyQueueState = { ready: false, pending: [], saving: false, error: '' };
  let flushing: Promise<void> | undefined;
  const listeners = new Set<() => void>();
  const emit = (next: PrivacyQueueState) => {
    state = next;
    for (const listener of listeners) listener();
  };
  async function read() {
    return parsePrivacyRestrictions(await options.read());
  }
  async function write(pending: readonly PrivacyRestriction[]) {
    await options.write(pending);
    if (JSON.stringify(await read()) !== JSON.stringify(pending))
      throw Error('Privacy persistence could not be verified.');
  }
  async function refresh() {
    try {
      await options.lock(async () => {
        const pending = await read();
        // Keep an unpersisted restriction if a storage failure occurred.
        emit({
          ...state,
          ready: true,
          pending: [
            ...pending,
            ...state.pending.filter(
              (row) => !pending.some((saved) => saved.operationId === row.operationId),
            ),
          ],
        });
      });
    } catch {
      emit({
        ...state,
        ready: false,
        error: 'Privacy changes could not be saved. Sharing is paused.',
      });
      throw Error(state.error);
    }
  }
  async function restrict(input: PrivacyRestriction) {
    if (
      !input.operationId ||
      input.operationId.length > 120 ||
      !Number.isSafeInteger(input.occurredAt) ||
      !['tonight', 'indefinite', 'stop-intent'].includes(input.mode) ||
      (input.mode === 'stop-intent' &&
        (typeof input.targetOperationId !== 'string' ||
          !input.targetOperationId ||
          input.targetOperationId.length > 80))
    )
      throw Error('Invalid privacy change.');
    resolveSocialNight(input.occurredAt, input.timeZone);
    // Restrict outgoing actions immediately, including while storage is writing.
    emit({ ...state, saving: true, pending: [...state.pending, input], error: '' });
    try {
      await options.lock(async () => {
        const saved = await read();
        const pending = [...saved];
        for (const row of state.pending)
          if (!pending.some((existing) => existing.operationId === row.operationId))
            pending.push(row);
        if (pending.length > 100) throw Error('Privacy queue full.');
        await write(pending);
        emit({ ...state, ready: true, pending, error: '' });
      });
    } catch {
      emit({
        ...state,
        ready: false,
        error: 'Privacy changes could not be saved. Sharing is paused.',
      });
      throw Error(state.error);
    } finally {
      emit({ ...state, saving: false });
    }
  }
  async function flush() {
    if (flushing) return flushing;
    flushing = (async () => {
      if (state.saving) return;
      try {
        // Persist any restriction retained after a previous storage failure.
        await options.lock(async () => {
          const saved = await read();
          const pending = [...saved];
          for (const row of state.pending)
            if (!pending.some((existing) => existing.operationId === row.operationId))
              pending.push(row);
          if (pending.length > 100) throw Error('Privacy queue full.');
          await write(pending);
          emit({ ...state, ready: true, pending, error: '' });
        });
        while (state.pending.length && !state.saving) {
          const next = state.pending[0];
          await options.send(next);
          await options.lock(async () => {
            const saved = await read();
            const pending = saved.filter((row) => row.operationId !== next.operationId);
            await write(pending);
            emit({
              ...state,
              pending: [
                ...pending,
                ...state.pending.filter(
                  (row) =>
                    row.operationId !== next.operationId &&
                    !pending.some((saved) => saved.operationId === row.operationId),
                ),
              ],
              error: '',
            });
          });
        }
      } catch {
        emit({ ...state, error: 'Waiting for connection to hide your shared activity' });
      }
    })().finally(() => {
      flushing = undefined;
    });
    return flushing;
  }
  return {
    getSnapshot: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    refresh,
    restrict,
    flush,
    async assertCanShare() {
      await refresh();
      if (!state.ready || state.pending.length || state.saving)
        throw Error('Waiting for connection to hide your shared activity');
    },
  };
}
export function pendingGhostMode(state: PrivacyQueueState, now: number) {
  if (state.pending.some((row) => row.mode === 'indefinite')) return 'indefinite';
  if (
    state.pending.some(
      (row) =>
        row.mode === 'tonight' && resolveSocialNight(row.occurredAt, row.timeZone).expiresAt > now,
    )
  )
    return 'tonight';
  return 'off';
}
