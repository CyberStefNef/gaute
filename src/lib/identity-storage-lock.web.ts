export async function identityStorageLock<T>(key: string, work: () => Promise<T>): Promise<T> {
  if (!navigator.locks) throw Error('This browser cannot safely coordinate identity storage.');
  return navigator.locks.request(`gaute-identity-storage:${key}`, work);
}
