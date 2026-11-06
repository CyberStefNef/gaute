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
  getItemAsync: (key: string) => Promise<string | null>;
  setItemAsync: (key: string, value: string) => Promise<void>;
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
    // Better Auth 1.7's Expo client also uses the asynchronous API.
    async getItemAsync(key: string) {
      try {
        return await storage.getItemAsync(key);
      } catch {
        return fail();
      }
    },
    async setItemAsync(key: string, value: string) {
      let previous: string | null = null;
      try {
        previous = await storage.getItemAsync(key);
      } catch {
        return fail();
      }
      try {
        await storage.setItemAsync(key, value);
        if ((await storage.getItemAsync(key)) !== value) fail();
      } catch {
        if (previous !== null)
          try {
            await storage.setItemAsync(key, previous);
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
