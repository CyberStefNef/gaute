// Browsers run idle callbacks between frames. React Native's version runs on its
// own timer and kept starving storage replies: Tonight waited minutes for a
// saved group while catalogue work yielded. Native yields with a plain timer.
const browserIdle = () =>
  typeof document !== 'undefined' && typeof globalThis.requestIdleCallback === 'function';

// Browser JS shares its thread with rendering, so slices stay inside a frame.
// Native JS has its own thread and its timers wait for the next frame: short
// slices there spent most of a slow device's time waiting, not working.
const sliceMs = () => (browserIdle() ? 3 : 24);

/** Yield CPU work to input, even when its caller already uses an async API. */
export const yieldToInput = (signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    signal?.throwIfAborted();
    let idle: ReturnType<typeof requestIdleCallback> | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = () => {
      signal?.removeEventListener('abort', abort);
      resolve();
    };
    const abort = () => {
      if (idle !== undefined) cancelIdleCallback(idle);
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      reject(signal?.reason);
    };
    signal?.addEventListener('abort', abort, { once: true });
    if (browserIdle()) idle = globalThis.requestIdleCallback(finish, { timeout: 50 });
    else timer = setTimeout(finish, 0);
  });

export function finishSteps<T>(steps: Generator<void, T>): T {
  let next = steps.next();
  while (!next.done) next = steps.next();
  return next.value;
}

export async function runSteps<T>(
  steps: Generator<void, T>,
  signal?: AbortSignal,
  yieldWork: (signal?: AbortSignal) => Promise<void> = yieldToInput,
): Promise<T> {
  try {
    // Never start a large job in a fetch completion or input's microtask turn.
    await yieldWork(signal);
    for (;;) {
      signal?.throwIfAborted();
      const start = performance.now();
      let count = 0;
      do {
        const next = steps.next();
        if (next.done) return next.value;
      } while (++count < 1024 && performance.now() - start < sliceMs());
      await yieldWork(signal);
    }
  } finally {
    steps.return(undefined as never);
  }
}

/** Stable, interruptible merge sort; returning the same ordering as Array.sort. */
export function* sortSteps<T>(values: T[], compare: (a: T, b: T) => number): Generator<void, T[]> {
  let source = values,
    target = new Array<T>(values.length);
  for (let width = 1; width < source.length; width *= 2) {
    for (let start = 0; start < source.length; start += width * 2) {
      const middle = Math.min(start + width, source.length),
        end = Math.min(start + width * 2, source.length);
      let left = start,
        right = middle;
      for (let at = start; at < end; at++) {
        target[at] =
          left < middle && (right >= end || !(compare(source[left], source[right]) > 0))
            ? source[left++]
            : source[right++];
        if (at % 32 === 0) yield;
      }
    }
    [source, target] = [target, source];
  }
  return source;
}

/** JSON-shaped structural sharing, split across turns before publishing a query. */
export function* shareSteps(a: unknown, b: any, depth = 0): Generator<void, any> {
  if (a === b) return a;
  if (depth > 500) return b;
  if (
    !a ||
    !b ||
    typeof a !== 'object' ||
    typeof b !== 'object' ||
    Array.isArray(a) !== Array.isArray(b)
  )
    return b;
  const old = a as Record<string, unknown>;
  const keys = Object.keys(b);
  let equal = Object.keys(a).length === keys.length;
  const copy: any = Array.isArray(b) ? [] : {};
  for (const key of keys) {
    const value = yield* shareSteps(old[key], b[key], depth + 1);
    if (key === '__proto__')
      Object.defineProperty(copy, key, {
        value,
        enumerable: true,
        configurable: true,
        writable: true,
      });
    else copy[key] = value;
    if (!Object.hasOwn(old, key) || value !== old[key]) equal = false;
    yield;
  }
  return equal ? a : copy;
}
