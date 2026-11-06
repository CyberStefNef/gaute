import { resolveSocialNight } from './social-night';
import { privateLocalEditAsync } from './private-local-edits';

export type VisitInput = {
  operationId: string;
  venueId: string;
  occurredAt: number;
  timeZone: string;
  audience: 'private' | 'friends' | 'group';
  groupLinkId?: string;
  groupAudience?: string[];
  groupEveningRevision?: number;
  groupParticipationRevision?: number;
  privacyRevision: number;
  /** Private history only; never becomes live status (see convex checkIn). */
  historyOnly?: true;
};
export type CachedVisit = {
  operationId: string;
  id?: string;
  venueId: string;
  venueName: string;
  occurredAt: number;
  timeZone: string;
  audience: 'private' | 'friends' | 'group';
  endedAt: number | null;
};
export type VisitOperation =
  | {
      kind: 'create';
      input: VisitInput;
      venueName: string;
      review?: boolean;
      privateOnly?: boolean;
    }
  | {
      kind: 'delete' | 'withdraw' | 'end';
      operationId: string;
      endedAt?: number;
      creation?: { input: VisitInput; venueName: string };
    };
type SavedJournal = {
  version: 1;
  revision: number;
  entries: CachedVisit[];
  pending: VisitOperation[];
  audiencePreference?: VisitInput['audience'];
};
export type VisitJournalState = SavedJournal & {
  ready: boolean;
  saving: boolean;
  syncing: boolean;
  error: string;
};
type Page = { revision: number; page: CachedVisit[] };
type Options = {
  read: () => Promise<unknown>;
  write: (value: SavedJournal) => Promise<void>;
  lock: <T>(work: () => Promise<T>) => Promise<T>;
  beforeFlush: () => Promise<unknown>;
  beforeShare: () => Promise<void>;
  create: (input: VisitInput, privateOnly: boolean) => Promise<string | null>;
  restrict: (operationId: string, remove: boolean) => Promise<{ revision: number }>;
  end: (operationId: string) => Promise<{ revision: number }>;
  reconcile: (operationIds: string[]) => Promise<Page>;
  needsReview: (error: unknown) => boolean;
  now?: () => number;
};
const initial = (): SavedJournal => ({ version: 1, revision: 0, entries: [], pending: [] });
const key = (op: VisitOperation) => (op.kind === 'create' ? op.input.operationId : op.operationId);
const storageError = 'Visit history could not be saved. Sharing is paused.';
function validateInput(input: VisitInput) {
  if (
    !input ||
    !input.operationId ||
    input.operationId.length > 80 ||
    typeof input.venueId !== 'string' ||
    !input.venueId ||
    input.venueId.length > 150 ||
    !Number.isSafeInteger(input.occurredAt) ||
    input.occurredAt < 0 ||
    !Number.isSafeInteger(input.privacyRevision) ||
    input.privacyRevision < 0 ||
    !['private', 'friends', 'group'].includes(input.audience) ||
    (input.audience === 'group' &&
      (typeof input.groupLinkId !== 'string' ||
        !input.groupLinkId ||
        input.groupLinkId.length > 150 ||
        !Array.isArray(input.groupAudience) ||
        input.groupAudience.length > 50 ||
        input.groupAudience.some((id) => typeof id !== 'string' || !id || id.length > 150)))
  )
    throw Error('Invalid saved visit.');
  resolveSocialNight(input.occurredAt, input.timeZone);
}
function validateEntry(entry: CachedVisit) {
  validateInput({
    ...entry,
    audience: entry.audience === 'group' ? 'private' : entry.audience,
    privacyRevision: 0,
  });
  if (
    typeof entry.venueName !== 'string' ||
    entry.venueName.length > 300 ||
    (entry.id !== undefined && typeof entry.id !== 'string') ||
    (entry.endedAt !== null && !Number.isSafeInteger(entry.endedAt))
  )
    throw Error('Invalid saved visit.');
}
export function parseVisitJournal(input: unknown): SavedJournal {
  const value = input as SavedJournal | null;
  if (value == null) return initial();
  if (
    value.version !== 1 ||
    !Number.isSafeInteger(value.revision) ||
    value.revision < 0 ||
    !Array.isArray(value.entries) ||
    value.entries.length > 500 ||
    !Array.isArray(value.pending) ||
    value.pending.length > 200 ||
    (value.audiencePreference !== undefined &&
      !['private', 'friends', 'group'].includes(value.audiencePreference))
  )
    throw Error(storageError);
  value.entries.forEach(validateEntry);
  for (const op of value.pending) {
    if (op.kind === 'create') {
      validateInput(op.input);
      if (
        typeof op.venueName !== 'string' ||
        op.venueName.length > 300 ||
        (op.review !== undefined && typeof op.review !== 'boolean') ||
        (op.privateOnly !== undefined && typeof op.privateOnly !== 'boolean')
      )
        throw Error(storageError);
    } else if (
      !['delete', 'withdraw', 'end'].includes(op.kind) ||
      !op.operationId ||
      op.operationId.length > 80 ||
      (op.kind === 'end' && !Number.isSafeInteger(op.endedAt))
    )
      throw Error(storageError);
  }
  for (const op of value.pending)
    if (op.kind !== 'create' && op.creation) {
      validateInput(op.creation.input);
      if (
        op.creation.input.operationId !== op.operationId ||
        typeof op.creation.venueName !== 'string' ||
        op.creation.venueName.length > 300
      )
        throw Error(storageError);
    }
  if (
    new Set(value.pending.map(key)).size !== value.pending.length ||
    new Set(value.entries.map((row) => row.operationId)).size !== value.entries.length
  )
    throw Error(storageError);
  return value;
}
export function createVisitJournal(options: Options) {
  const now = options.now ?? Date.now;
  let state: VisitJournalState = {
    ...initial(),
    ready: false,
    saving: false,
    syncing: false,
    error: '',
  };
  let flushing: Promise<void> | undefined;
  let fullyReconciledRevision = -1;
  let retained: VisitOperation[] = [];
  const listeners = new Set<() => void>();
  const emit = (patch: Partial<VisitJournalState>) => {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  };
  async function read(): Promise<SavedJournal> {
    return parseVisitJournal(await options.read());
  }
  async function persist(value: SavedJournal) {
    if (
      value.pending.length > 200 ||
      value.pending.filter((op) => op.kind === 'create').length > 100
    )
      throw Error('Visit queue is full. Sync or remove pending visits first.');
    value.entries.sort(
      (a, b) => b.occurredAt - a.occurredAt || a.operationId.localeCompare(b.operationId),
    );
    // Pending visits stay in the durable operations even outside the 500-row cache.
    value.entries = value.entries.slice(0, 500);
    await options.write(value);
    if (JSON.stringify(await read()) !== JSON.stringify(value)) throw Error(storageError);
    retained = retained.filter(
      (op) => !value.pending.some((saved) => key(saved) === key(op) && saved.kind === op.kind),
    );
    emit({ ...value, ready: true, error: '' });
  }
  async function update(change: (saved: SavedJournal) => void) {
    try {
      await options.lock(async () => {
        const saved = await read();
        for (const op of retained) {
          saved.pending = saved.pending.filter((existing) => key(existing) !== key(op));
          saved.pending.unshift(op);
        }
        change(saved);
        await persist(saved);
      });
    } catch (error) {
      emit({ ready: false, error: storageError });
      throw error;
    }
  }
  async function refresh() {
    try {
      await options.lock(async () => {
        const saved = await read();
        for (const op of retained) {
          saved.pending = saved.pending.filter((existing) => key(existing) !== key(op));
          saved.pending.unshift(op);
        }
        if (retained.length) await persist(saved);
        else emit({ ...saved, ready: true, error: '' });
      });
    } catch {
      emit({ ready: false, error: storageError });
    }
  }
  async function save(input: VisitInput, venueName: string) {
    validateInput(input);
    if (typeof venueName !== 'string' || venueName.length > 300)
      throw Error('Invalid saved visit.');
    emit({ saving: true });
    try {
      await update((saved) => {
        const existing = saved.pending.find((op) => key(op) === input.operationId);
        if (existing) {
          if (
            existing.kind !== 'create' ||
            JSON.stringify(existing.input) !== JSON.stringify(input)
          )
            throw Error('Operation ID was already used.');
          return;
        }
        if (saved.entries.some((row) => row.operationId === input.operationId)) return;
        saved.pending.push({ kind: 'create', input: { ...input }, venueName });
      });
    } finally {
      emit({ saving: false });
    }
  }
  async function restrict(operationId: string, remove: boolean) {
    if (!operationId || operationId.length > 80) throw Error('Invalid visit.');
    emit({ saving: true });
    try {
      await update((saved) => {
        const existing = saved.pending.find((op) => key(op) === operationId);
        const kind =
          remove || existing?.kind === 'delete' ? ('delete' as const) : ('withdraw' as const);
        // Keep an unsent visit when withdrawing it; the server tombstone forces its original input private.
        const creation =
          !remove && existing?.kind === 'create'
            ? { input: existing.input, venueName: existing.venueName }
            : !remove && (existing?.kind === 'withdraw' || existing?.kind === 'end')
              ? existing.creation
              : undefined;
        const restriction: VisitOperation = {
          kind,
          operationId,
          ...(creation ? { creation } : {}),
        };
        retained = [restriction, ...retained.filter((op) => key(op) !== operationId)];
        emit({
          ready: false,
          pending: [restriction, ...state.pending.filter((op) => key(op) !== operationId)],
        });
        saved.pending = saved.pending.filter((op) => key(op) !== operationId);
        saved.pending.unshift(restriction);
        if (creation) {
          const entry = {
            ...creation.input,
            venueName: creation.venueName,
            audience: 'private' as const,
            endedAt: null,
          };
          saved.entries = [
            entry,
            ...saved.entries.filter((row) => row.operationId !== operationId),
          ];
        }
        saved.entries = remove
          ? saved.entries.filter((row) => row.operationId !== operationId)
          : saved.entries.map((row) =>
              row.operationId === operationId ? { ...row, audience: 'private' as const } : row,
            );
      });
    } finally {
      emit({ saving: false });
    }
  }
  async function end(operationId: string) {
    if (!operationId || operationId.length > 80) throw Error('Invalid visit.');
    emit({ saving: true });
    try {
      await update((saved) => {
        const previous = saved.pending.find((op) => key(op) === operationId);
        if (previous && previous.kind !== 'create') return;
        const restriction: VisitOperation = {
          kind: 'end',
          operationId,
          endedAt: now(),
          ...(previous?.kind === 'create'
            ? { creation: { input: previous.input, venueName: previous.venueName } }
            : {}),
        };
        retained = [restriction, ...retained.filter((op) => key(op) !== operationId)];
        saved.pending = [restriction, ...saved.pending.filter((op) => key(op) !== operationId)];
        emit({ ready: false, pending: saved.pending });
      });
    } finally {
      emit({ saving: false });
    }
  }
  async function mergePage(result: Page, checked?: string[]) {
    if (!Number.isSafeInteger(result.revision) || result.revision < 0 || result.page.length > 100)
      throw Error('Invalid visit history.');
    result.page.forEach(validateEntry);
    await update((saved) => {
      if (result.revision < saved.revision) return;
      saved.revision = result.revision;
      const entries = new Map(saved.entries.map((row) => [row.operationId, row]));
      if (checked) for (const id of checked) entries.delete(id);
      for (const row of result.page) entries.set(row.operationId, row);
      for (const op of saved.pending) {
        if (op.kind === 'delete') entries.delete(op.operationId);
        if (op.kind === 'withdraw') {
          const row = entries.get(op.operationId);
          if (row) entries.set(op.operationId, { ...row, audience: 'private' });
        }
        if (op.kind === 'end') {
          const row = entries.get(op.operationId);
          if (row) entries.set(op.operationId, { ...row, endedAt: op.endedAt! });
        }
      }
      saved.entries = [...entries.values()];
    });
  }
  async function flush() {
    if (flushing) return flushing;
    flushing = (async () => {
      emit({ syncing: true });
      try {
        await refresh();
        if (!state.ready) return;
        await options.beforeFlush();
        while (true) {
          await refresh();
          if (!state.ready || state.saving) return;
          const next =
            state.pending.find((op) => op.kind !== 'create') ??
            state.pending.find((op) => op.kind === 'create' && !op.review);
          if (!next) break;
          if (next.kind !== 'create') {
            const result =
              next.kind === 'end'
                ? await options.end(next.operationId)
                : await options.restrict(next.operationId, next.kind === 'delete');
            // The server has fenced this exact arrival. An unsent/in-flight
            // creation can now only return its existing history or save privately.
            if (next.kind === 'end' && next.creation)
              await options.create(next.creation.input, false);
            await update((saved) => {
              saved.revision = Math.max(saved.revision, result.revision);
              const current = saved.pending.find((op) => key(op) === next.operationId);
              saved.pending = saved.pending.filter(
                (op) => key(op) !== next.operationId || op.kind !== next.kind,
              );
              if (next.kind === 'withdraw' && current?.kind === 'withdraw' && current.creation)
                saved.pending.push({ kind: 'create', ...current.creation, privateOnly: true });
              if (next.kind === 'delete')
                saved.entries = saved.entries.filter((row) => row.operationId !== next.operationId);
            });
          } else {
            try {
              if (next.input.audience !== 'private' && !next.privateOnly) {
                if (
                  next.input.occurredAt < now() - 5 * 60_000 ||
                  resolveSocialNight(next.input.occurredAt, next.input.timeZone).expiresAt <= now()
                )
                  throw new VisitReviewError();
                await options.beforeShare();
                // Re-read restrictions written by another tab before disclosure.
                await refresh();
                if (state.pending.some((op) => op.kind !== 'create')) continue;
                if (!state.pending.some((op) => op.kind === 'create' && key(op) === key(next)))
                  continue;
              }
              const id = await options.create(next.input, Boolean(next.privateOnly));
              await update((saved) => {
                // A restriction enqueued while the request was in flight wins.
                const current = saved.pending.find((op) => key(op) === key(next));
                if (current?.kind !== 'create') return;
                saved.pending = saved.pending.filter((op) => key(op) !== key(next));
                if (id)
                  saved.entries = [
                    {
                      ...next.input,
                      id,
                      venueName: next.venueName,
                      endedAt: null,
                      audience: next.privateOnly ? 'private' : next.input.audience,
                    },
                    ...saved.entries.filter((row) => row.operationId !== key(next)),
                  ];
              });
            } catch (error) {
              if (!(error instanceof VisitReviewError) && !options.needsReview(error)) throw error;
              await update((saved) => {
                saved.pending = saved.pending.map((op) =>
                  op.kind === 'create' && key(op) === key(next) ? { ...op, review: true } : op,
                );
              });
            }
          }
        }
        // A bounded revision probe avoids rereading up to 500 unchanged visits
        // on every ten-second retry tick. A new device starts with a full pass.
        const revision = (await options.reconcile([])).revision;
        if (!Number.isSafeInteger(revision) || revision < 0) throw Error('Invalid visit history.');
        if (revision !== fullyReconciledRevision) {
          const ids = state.entries.map((row) => row.operationId);
          let consistent = true;
          for (let offset = 0; offset < ids.length; offset += 100) {
            const checked = ids.slice(offset, offset + 100);
            const page = await options.reconcile(checked);
            if (page.revision !== revision) consistent = false;
            await mergePage(page, checked);
          }
          fullyReconciledRevision = consistent ? revision : -1;
        }
      } catch {
        emit({
          error: state.ready
            ? 'Visits are waiting for connection. Sharing changes may need review.'
            : storageError,
        });
      } finally {
        emit({ syncing: false });
      }
    })().finally(() => {
      flushing = undefined;
    });
    return flushing;
  }
  return {
    getSnapshot: () => state,
    subscribe: (changed: () => void) => {
      listeners.add(changed);
      return () => {
        listeners.delete(changed);
      };
    },
    refresh,
    save,
    restrict,
    end,
    async setAudiencePreference(audience: VisitInput['audience'], synchronized = false) {
      if (!['private', 'friends', 'group'].includes(audience))
        throw Error('Invalid audience preference.');
      const apply = () =>
        update((saved) => {
          saved.audiencePreference = audience;
        });
      if (synchronized) await apply();
      else
        await privateLocalEditAsync(apply, (data) => ({ ...data, audience }), {
          audience: state.audiencePreference,
        });
    },
    mergePage,
    flush,
    async assertCanShare() {
      await refresh();
      if (!state.ready || state.saving || state.pending.some((op) => op.kind !== 'create'))
        throw Error('Waiting for connection to apply visit privacy changes');
    },
  };
}
export class VisitReviewError extends Error {}
export function journalVisits(
  state: VisitJournalState,
): (CachedVisit & { pending: boolean; review: boolean })[] {
  const rows = new Map(
    state.entries.map((row) => [row.operationId, { ...row, pending: false, review: false }]),
  );
  for (const op of state.pending) {
    if (op.kind === 'create')
      rows.set(key(op), {
        ...op.input,
        venueName: op.venueName,
        endedAt: null,
        audience: op.privateOnly ? 'private' : op.input.audience,
        pending: true,
        review: Boolean(op.review),
      });
    else if (op.kind === 'end') {
      const row =
        rows.get(op.operationId) ??
        (op.creation
          ? {
              ...op.creation.input,
              venueName: op.creation.venueName,
              audience: 'private' as const,
              endedAt: op.endedAt!,
              pending: true,
              review: false,
            }
          : undefined);
      if (row) rows.set(op.operationId, { ...row, endedAt: op.endedAt!, pending: true });
    } else if (op.kind === 'delete') rows.delete(op.operationId);
    else {
      const row = rows.get(op.operationId);
      if (row) rows.set(op.operationId, { ...row, audience: 'private', pending: true });
    }
  }
  return [...rows.values()].sort(
    (a, b) => b.occurredAt - a.occurredAt || a.operationId.localeCompare(b.operationId),
  );
}
