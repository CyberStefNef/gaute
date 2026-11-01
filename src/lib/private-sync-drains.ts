// Retain drains independently of React registration lifetime. A component may
// unmount while its asynchronous store write is still settling.
export function privateSyncDrains() {
  let current: (() => Promise<void>) | undefined;
  const pending = new Set<Promise<void>>();
  function stop(callback: () => Promise<void>) {
    const drain = (async () => {
      await callback();
    })();
    pending.add(drain);
    void drain.finally(() => pending.delete(drain)).catch(() => {});
    return drain;
  }
  return {
    register(callback: () => Promise<void>) {
      current = callback;
      return () => {
        const drain = stop(callback);
        if (current === callback) current = undefined;
        return drain;
      };
    },
    async stop() {
      if (current) stop(current);
      await Promise.all([...pending]);
    },
  };
}
