import { SocialCredentialStorageError } from './social-auth-storage';

type Checkpoint =
  | { version: 1; kind: 'creating' }
  | { version: 1; kind: 'owned'; userId: string; personId: string };
export type GuestSessionState =
  | { status: 'active'; personId: string; userId: string }
  | { status: 'unavailable'; reason: 'storage' | 'connection' }
  | {
      status: 'recovery-required';
      reason: 'credentials-lost' | 'session-ended' | 'identity-changed' | 'deletion-requested';
    };

type Dependencies = {
  // This checkpoint contains no credential and never grants ownership. Keep it
  // alongside local history so losing the vault cannot reset an existing guest.
  readCheckpoint: () => Promise<unknown>;
  writeCheckpoint: (value: Checkpoint) => Promise<void>;
  hasCredential: () => boolean | Promise<boolean>;
  assertCredentialStorage: () => void;
  getSession: () => Promise<{ userId: string } | null>;
  createAnonymousSession: () => Promise<void>;
  // Must resolve ownership through a live authenticated server operation.
  ensureOwner: () => Promise<string>;
};

function checkpoint(value: unknown): Checkpoint | null {
  if (value === null) return null;
  if (value && typeof value === 'object' && 'version' in value && value.version === 1) {
    if ('kind' in value && value.kind === 'creating') return { version: 1, kind: 'creating' };
    if (
      'kind' in value &&
      value.kind === 'owned' &&
      'userId' in value &&
      typeof value.userId === 'string' &&
      value.userId &&
      'personId' in value &&
      typeof value.personId === 'string' &&
      value.personId
    )
      return { version: 1, kind: 'owned', userId: value.userId, personId: value.personId };
  }
  throw new SocialCredentialStorageError();
}

// Single-flight guest initialization; catalogue/local plans never need to
// await the background connection. There is deliberately no implicit reset or merge API.
export function createGuestSessionCoordinator(deps: Dependencies) {
  let pending: Promise<GuestSessionState> | undefined;
  async function connect(): Promise<GuestSessionState> {
    try {
      let saved: Checkpoint | null;
      try {
        saved = checkpoint(await deps.readCheckpoint());
      } catch {
        throw new SocialCredentialStorageError();
      }
      const hasCredential = await deps.hasCredential();
      deps.assertCredentialStorage();
      // An owned guest without credentials needs explicit recovery. An interrupted
      // creation never stored a credential, so nothing on this device could have
      // used that identity: creating a guest again cannot strand any data.
      if (!hasCredential && saved?.kind === 'owned')
        return { status: 'recovery-required', reason: 'credentials-lost' };
      let session = hasCredential ? await deps.getSession() : null;
      deps.assertCredentialStorage();
      if (!session && saved?.kind === 'owned')
        return { status: 'recovery-required', reason: 'session-ended' };
      if (!session) {
        // Persist intent BEFORE the non-idempotent provider request. A lost
        // response must not turn the next launch into another identity creation.
        await save({ version: 1, kind: 'creating' });
        await deps.createAnonymousSession();
        deps.assertCredentialStorage();
        if (!(await deps.hasCredential())) throw new SocialCredentialStorageError();
        session = await deps.getSession();
      }
      deps.assertCredentialStorage();
      if (!session) return { status: 'recovery-required', reason: 'session-ended' };
      if (saved?.kind === 'owned' && saved.userId !== session.userId)
        return { status: 'recovery-required', reason: 'identity-changed' };
      const personId = await deps.ensureOwner();
      deps.assertCredentialStorage();
      if (saved?.kind === 'owned' && saved.personId !== personId)
        return { status: 'recovery-required', reason: 'identity-changed' };
      await save({ version: 1, kind: 'owned', userId: session.userId, personId });
      return { status: 'active', userId: session.userId, personId };
    } catch (error) {
      // The supported client may catch a vault exception inside a fetch hook.
      try {
        deps.assertCredentialStorage();
      } catch {
        return { status: 'unavailable', reason: 'storage' };
      }
      return {
        status: 'unavailable',
        reason: error instanceof SocialCredentialStorageError ? 'storage' : 'connection',
      };
    }
  }
  async function save(value: Checkpoint) {
    try {
      await deps.writeCheckpoint(value);
      if (JSON.stringify(checkpoint(await deps.readCheckpoint())) !== JSON.stringify(value))
        throw new SocialCredentialStorageError();
    } catch {
      throw new SocialCredentialStorageError();
    }
  }
  return {
    connect() {
      if (!pending)
        pending = connect().finally(() => {
          pending = undefined;
        });
      return pending;
    },
  };
}
