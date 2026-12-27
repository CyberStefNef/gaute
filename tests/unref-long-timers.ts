// Real expiry timers hours or days ahead must not keep the unit-test worker alive.
// Fake timers still replace this wrapper and execute the actual scheduled mutations.
const originalSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = ((callback: () => void, delay?: number, ...args: unknown[]) => {
  const timer = originalSetTimeout(callback, delay, ...args);
  if (Number(delay) > 60_000) (timer as unknown as NodeJS.Timeout).unref();
  return timer;
}) as typeof setTimeout;
