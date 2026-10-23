import { startTransition, useEffect, useState } from 'react';

/** Keep the usable projection while its replacement is prefetched in CPU slices. */
export function useBackgroundValue<T>(load: (signal: AbortSignal) => Promise<T>, initial: T) {
  const [state, setState] = useState<{ value: T; completed?: typeof load }>({ value: initial });
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) startTransition(() => setState({ value, completed: load }));
      })
      .catch(() => {
        if (!controller.signal.aborted) setState((previous) => ({ ...previous, completed: load }));
      });
    return () => controller.abort();
  }, [load]);
  return { value: state.value, pending: state.completed !== load };
}
