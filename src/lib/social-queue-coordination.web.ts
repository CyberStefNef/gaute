export function socialQueueLock<T>(key: string, work: () => Promise<T>): Promise<T> {
  if (!navigator.locks) return Promise.reject(Error('Private storage unavailable.'));
  return navigator.locks.request(key, work);
}

export function socialQueueLocks<T>(keys: string[], work: () => Promise<T>): Promise<T> {
  const ordered = [...new Set(keys)].sort();
  const acquire = (index: number): Promise<T> =>
    index === ordered.length ? work() : socialQueueLock(ordered[index], () => acquire(index + 1));
  return acquire(0);
}
