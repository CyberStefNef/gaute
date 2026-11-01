import type { SharedSession, QueueOperation, SharedItem } from './shared-protocol';
import { readPrivateRecoveryVersions } from './private-recovery-versions';
import {
  mergedGroupDraftIndex,
  mergedGroupDraftKey,
  type MergedGroupDraft,
} from './merged-group-drafts';
function assertNoCredentials(value: unknown) {
  let nodes = 0;
  const forbidden =
    /^(?:token|memberToken|adminToken|viewToken|pushToken|cookie|credential|session|password|clientSecret|accessToken|refreshToken|idToken|access_token|refresh_token|authorization)$/i;
  function inspect(row: unknown, depth = 0) {
    if (++nodes > 300_000 || depth > 20)
      throw Error('Saved personal export data needs storage recovery.');
    if (row && typeof row === 'object')
      for (const [key, child] of Object.entries(row)) {
        if (forbidden.test(key))
          throw Error(
            'Saved personal data contains a credential field. Recover this storage before exporting.',
          );
        inspect(child, depth + 1);
      }
  }
  inspect(value);
}
type IO = { readState: <T>(key: string) => Promise<T | null> };
function ownOperation(row: QueueOperation) {
  const item = (value: SharedItem | undefined) =>
    value
      ? Object.fromEntries(
          [
            'id',
            'venueId',
            'venue',
            'beer',
            'kind',
            'price',
            'ml',
            'note',
            'condition',
            'done',
            'addedAt',
            'rank',
          ]
            .filter((key) => key in value)
            .map((key) => [key, value[key as keyof SharedItem]]),
        )
      : undefined;
  return {
    id: row.id,
    itemId: row.itemId,
    type: row.type,
    occurredAt: row.occurredAt,
    memberId: row.memberId,
    delta: row.delta,
    privacyRevision: row.privacyRevision,
    ...(row.item ? { item: item(row.item) } : {}),
    ...(row.patch
      ? { patch: { done: row.patch.done, note: row.patch.note, rank: row.patch.rank } }
      : {}),
  };
}
export async function localIdentityExport(
  origin: string,
  personId: string,
  aliases: string[],
  io: IO,
) {
  if (aliases.length > 100)
    throw Error('Request a larger identity export through authenticated support.');
  const scope = new URL(origin).origin,
    rows = [];
  let bytes = 0;
  for (const owner of [...new Set([personId, ...aliases])]) {
    const prefix = `${scope}:${owner}`;
    const [archive, versions, recovery, manifest, session] = await Promise.all([
      io.readState<{
        version: number;
        plan: unknown[];
        profile: unknown;
        favorites?: string[];
        settings?: unknown;
      }>(`identityLocal:${prefix}`),
      io.readState<unknown[]>(`privateSync:${prefix}:drafts`),
      io.readState<unknown>(`privateSync:${prefix}:recovery`),
      io.readState<MergedGroupDraft[]>(mergedGroupDraftIndex(scope, owner)),
      io.readState<SharedSession>(`identitySession:${prefix}`),
    ]);
    const drafts = [];
    const recoveryVersions = await readPrivateRecoveryVersions(
      `privateSync:${prefix}`,
      io.readState,
    );
    const completed = await io.readState<{ id: string }>(`privateSync:${prefix}:recoveryComplete`);
    const latestRecovery = recoveryVersions.at(-1);
    for (const entry of manifest ?? []) {
      const saved = await io.readState<SharedSession>(
        mergedGroupDraftKey(scope, owner, entry.sourceId),
      );
      if (saved)
        drafts.push({ memberName: saved.memberName, pending: saved.outbox.map(ownOperation) });
    }
    const row = {
      profileId: owner,
      localArchive: archive
        ? {
            plan: archive.plan,
            profile: archive.profile,
            favorites: archive.favorites ?? [],
            ...(archive.settings ? { settings: archive.settings } : {}),
          }
        : null,
      savedDeviceVersions: [
        ...(versions ?? []),
        ...recoveryVersions.map(({ savedAt, data }) => ({ savedAt, data })),
      ],
      pendingPrivateSyncRecovery: latestRecovery
        ? completed?.id === latestRecovery.id
          ? null
          : latestRecovery.data
        : recovery,
      pendingGroupWork: session?.outbox.map(ownOperation) ?? [],
      mergedGroupDrafts: drafts,
    };
    assertNoCredentials(row);
    bytes += new TextEncoder().encode(JSON.stringify(row)).byteLength;
    if (bytes > 40 * 1024 * 1024)
      throw Error(
        'Saved device versions exceed the export limit. Request your data through authenticated support.',
      );
    rows.push(row);
  }
  return rows;
}
