// Better Auth's Expo storage adapter catches persistence errors. Keep a
// separate failure latch so callers cannot mistake its HTTP success for a
// durably saved session. Never put the rejected value in diagnostics.
export class SocialCredentialStorageError extends Error {
  constructor() {
    super('Session credentials could not be stored safely.');
    this.name = 'SocialCredentialStorageError';
  }
}

export function verifiedAuthStorage(storage: {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}) {
  let failed = false;
  function fail(): never {
    failed = true;
    throw new SocialCredentialStorageError();
  }
  return {
    getItem(key: string) {
      try {
        return storage.getItem(key);
      } catch {
        return fail();
      }
    },
    setItem(key: string, value: string) {
      let previous: string | null = null;
      try {
        previous = storage.getItem(key);
      } catch {
        return fail();
      }
      try {
        storage.setItem(key, value);
        if (storage.getItem(key) !== value) fail();
      } catch {
        // The provider hook may already have preserved both owners. Retain the
        // last usable local credential while reporting the failed new write.
        if (previous !== null)
          try {
            storage.setItem(key, previous);
          } catch {
            /* Keep the failure latched. */
          }
        fail();
      }
    },
    assertHealthy() {
      if (failed) fail();
    },
  };
}
