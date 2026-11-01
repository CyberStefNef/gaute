// The descriptor is a restart fence, never an ownership credential. Only live
// authenticated server replies decide the destination. Local archives commit
// before this fence is removed, so a lost response can be retried safely.
export type IdentityTransition = {
  version: 1;
  fromPersonId: string | null;
  kind: 'pair' | 'switch' | 'provider' | 'offer' | 'merge';
  createdAt: number;
};
type IO = {
  read: <T>(key: string) => Promise<T | null>;
  write: (key: string, value: unknown) => Promise<void>;
};
export function identityTransitions(origin: string, io: IO) {
  const key = `identityTransition:${new URL(origin).origin}`;
  async function verified(target: string, value: unknown) {
    await io.write(target, value);
    if (JSON.stringify(await io.read(target)) !== JSON.stringify(value))
      throw Error('Identity transition could not be saved. Access has not been discarded.');
  }
  return {
    read: () => io.read<IdentityTransition>(key),
    async prepare(kind: IdentityTransition['kind'], fromPersonId: string | null) {
      const prior = await io.read<IdentityTransition>(key);
      if (prior) {
        if (prior.kind !== kind || prior.fromPersonId !== fromPersonId)
          throw Error('Finish the saved identity transition first.');
        return prior;
      }
      const next: IdentityTransition = { version: 1, kind, fromPersonId, createdAt: Date.now() };
      await verified(key, next);
      return next;
    },
    async commit(owner: { personId: string; userId: string }, apply: () => Promise<void>) {
      const pending = await io.read<IdentityTransition>(key);
      if (!pending || pending.version !== 1)
        throw Error('Start an explicit identity transition first.');
      await apply();
      await verified(`socialIdentity:${new URL(origin).origin}`, {
        version: 1,
        kind: 'owned',
        ...owner,
      });
      await verified(key, null);
    },
    async finishOffer() {
      const pending = await io.read<IdentityTransition>(key);
      if (pending?.kind !== 'offer') throw Error('Source handoff is unavailable.');
      await verified(key, null);
    },
    async cancel(actualPersonId: string) {
      const pending = await io.read<IdentityTransition>(key);
      if (pending?.fromPersonId !== actualPersonId)
        throw Error(
          'The server identity changed. Finish restoring that profile before continuing.',
        );
      await verified(key, null);
    },
  };
}
