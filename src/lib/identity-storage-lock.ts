const tails = new Map<string, Promise<unknown>>();
export function identityStorageLock<T>(key: string, work: () => Promise<T>): Promise<T> {
  const next = (tails.get(key) ?? Promise.resolve()).catch(() => {}).then(work);
  tails.set(key, next);
  void next
    .finally(() => {
      if (tails.get(key) === next) tails.delete(key);
    })
    .catch(() => {});
  return next;
}
