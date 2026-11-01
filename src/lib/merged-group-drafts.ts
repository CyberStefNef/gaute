import type { SharedSession } from './shared-protocol';
export type MergedGroupDraft = { sourceId: string; memberName: string; count: number };
type Storage = {
  readState: <T>(key: string) => Promise<T | null>;
  writeState: (key: string, value: unknown) => Promise<void>;
};
export const mergedGroupDraftKey = (scope: string, owner: string, source: string) =>
  `identitySession:${scope}:${owner}:merge-draft:${source}`;
export const mergedGroupDraftIndex = (scope: string, owner: string) =>
  `identityMergedGroups:${scope}:${owner}`;
async function verified(key: string, value: unknown, io: Storage) {
  await io.writeState(key, value);
  if (JSON.stringify(await io.readState(key)) !== JSON.stringify(value))
    throw Error('Pending group work could not be preserved. The original remains available.');
}
export async function preserveMergedGroupDraft(
  scope: string,
  owner: string,
  source: string,
  io: Storage,
) {
  const key = `identitySession:${scope}:${source}`,
    session = await io.readState<SharedSession>(key);
  if (!session?.outbox.length) return;
  if (
    !session.memberId ||
    !session.memberToken ||
    session.outbox.length > 1000 ||
    session.outbox.some((op) => op.memberId && op.memberId !== session.memberId)
  )
    throw Error('The merged group draft needs membership recovery before it can be resumed.');
  const target = mergedGroupDraftKey(scope, owner, source),
    old = await io.readState<SharedSession>(target);
  // If an interrupted recovery already copied it, retain every original ID.
  if (old && (old.token !== session.token || old.memberId !== session.memberId))
    throw Error('Two different group drafts require review before recovery.');
  const outbox = [...(old?.outbox ?? [])];
  for (const op of session.outbox) if (!outbox.some((saved) => saved.id === op.id)) outbox.push(op);
  await verified(target, { ...session, outbox }, io);
  const indexKey = mergedGroupDraftIndex(scope, owner),
    index = (await io.readState<MergedGroupDraft[]>(indexKey)) ?? [];
  const next = [
    ...index.filter((row) => row.sourceId !== source),
    { sourceId: source, memberName: session.memberName ?? '', count: outbox.length },
  ];
  if (next.length > 100)
    throw Error('Review pending merged group work before combining more profiles.');
  await verified(indexKey, next, io);
  // Never clear the source until both the OS-vault copy and its index are durable.
  await verified(key, { ...session, outbox: [] }, io);
}
export async function removeMergedGroupDraft(
  scope: string,
  owner: string,
  source: string,
  io: Storage,
) {
  const key = mergedGroupDraftIndex(scope, owner),
    rows = (await io.readState<MergedGroupDraft[]>(key)) ?? [];
  // Keep the manifest until its credential copy has actually been removed.
  await verified(mergedGroupDraftKey(scope, owner, source), null, io);
  await verified(
    key,
    rows.filter((row) => row.sourceId !== source),
    io,
  );
}
