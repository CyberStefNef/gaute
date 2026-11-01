let tail: Promise<unknown> = Promise.resolve();
export function socialQueueLock<T>(_key: string, work: () => Promise<T>): Promise<T> {
  const result = tail.then(work, work);
  tail = result.catch(() => {});
  return result;
}

export function socialQueueLocks<T>(keys: string[], work: () => Promise<T>): Promise<T> {
  return socialQueueLock([...keys].sort().join('|'), work);
}
