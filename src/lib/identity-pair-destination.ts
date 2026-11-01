// An explicit recovery pairing may need a fresh destination session when the
// prior credential has ended. The old owner checkpoint/archive stays intact.
// Persist creation intent first: interrupted requests never create another guest.
type Saved = {
  version: 1;
  phase: 'creating' | 'ready';
  previousUserId: string | null;
  userId?: string;
  personId?: string;
};
export function identityPairDestination(deps: {
  read: () => Promise<Saved | null>;
  write: (value: Saved) => Promise<void>;
  previousUser: () => Promise<string | null>;
  session: () => Promise<{ userId: string } | null>;
  create: () => Promise<void>;
  ensureOwner: () => Promise<string>;
  healthy: () => void;
}) {
  async function save(value: Saved) {
    await deps.write(value);
    if (JSON.stringify(await deps.read()) !== JSON.stringify(value))
      throw Error(
        'Pairing destination could not be saved. Your previous profile remains archived.',
      );
  }
  return async () => {
    let saved = await deps.read(),
      session = await deps.session();
    deps.healthy();
    if (saved?.version !== undefined && saved.version !== 1)
      throw Error('Pairing destination needs recovery.');
    if (!session) {
      if (saved)
        throw Error(
          'Destination session creation was interrupted. Restore its access before retrying; no replacement guest was created.',
        );
      saved = { version: 1, phase: 'creating', previousUserId: await deps.previousUser() };
      await save(saved);
      await deps.create();
      deps.healthy();
      session = await deps.session();
    }
    deps.healthy();
    if (!session) throw Error('The isolated destination session could not be verified.');
    if (saved?.phase === 'ready' && saved.userId !== session.userId)
      throw Error('The pairing destination changed. Review this device again.');
    if (saved?.phase === 'creating' && saved.previousUserId === session.userId)
      throw Error('The original session is still selected. No new owner was assumed.');
    const personId = await deps.ensureOwner();
    deps.healthy();
    if (saved?.phase === 'ready' && saved.personId !== personId)
      throw Error('The pairing destination changed. Review this device again.');
    await save({
      version: 1,
      phase: 'ready',
      previousUserId: saved?.previousUserId ?? (await deps.previousUser()),
      userId: session.userId,
      personId,
    });
    return { personId, userId: session.userId };
  };
}
