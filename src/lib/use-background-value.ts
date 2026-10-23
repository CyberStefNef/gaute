import { startTransition, useCallback, useEffect, useState } from 'react';

/** Keep the usable projection while its replacement is prefetched in CPU slices. */
export function useBackgroundValue<T>(load: (signal: AbortSignal) => Promise<T>, initial: T) {
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<{
    value: T;
    completed?: typeof load;
    revision?: number;
    error?: unknown;
  }>({ value: initial });
  const retry = useCallback(() => setRevision((value) => value + 1), []);
  useEffect(() => {
    const controller = new AbortController();
    void Promise.resolve()
      .then(() => {
        controller.signal.throwIfAborted();
        return load(controller.signal);
      })
      .then((value) => {
        if (!controller.signal.aborted)
          startTransition(() => setState({ value, completed: load, revision }));
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setState((previous) => ({
            ...previous,
            completed: load,
            revision,
            error: error ?? new Error('Results could not be prepared'),
          }));
      });
    return () => controller.abort();
  }, [load, revision]);
  const pending = state.completed !== load || state.revision !== revision;
  return { value: state.value, pending, error: pending ? undefined : state.error, retry };
}
