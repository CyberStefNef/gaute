import { preserveMergedGroupDraft } from './merged-group-drafts';
import { readState, writeState } from './storage';
import { socialQueueLocks } from './social-queue-coordination';
import { mergedLocalJournal, mergedJournalOperations } from './merged-local-journal';
import type { SocialAuthRuntime } from './social-auth-runtime';
import { parseVisitJournal } from './social-visit-journal';
import { parsePrivacyRestrictions } from './social-privacy-queue';
import type { VisitJournalState } from './social-visit-journal';
import type { PrivacyRestriction } from './social-privacy-queue';
export async function reconcileMergedLocalState(
  runtime: SocialAuthRuntime,
  origin: string,
  targetId: string,
) {
  const { origins, revision } = await runtime.mergedIdentityOrigins();
  const scope = new URL(origin).origin,
    targetVisits = `socialIdentity:${scope}:visits:${targetId}`,
    targetPrivacy = `socialIdentity:${scope}:privacy:${targetId}`;
  if (origins.length) {
    // Another device may have pending work for the surviving profile as well.
    // End all pre-merge arrivals before any identity checkpoint can resume it.
    await socialQueueLocks([targetVisits, targetPrivacy], async () => {
      const current = parseVisitJournal(await readState(targetVisits));
      const privacy = parsePrivacyRestrictions(await readState(targetPrivacy));
      const next = mergedLocalJournal(
        current,
        { version: 1, revision: 0, entries: [], pending: [] },
        [],
        privacy,
        [],
        current.revision,
        Math.max(...origins.map((row) => row.mergedAt)),
      );
      await verified(targetVisits, next.journal);
    });
  }
  for (const source of origins) {
    await preserveMergedGroupDraft(scope, targetId, source.id, { readState, writeState });
    const sourceVisits = `socialIdentity:${scope}:visits:${source.id}`,
      sourcePrivacy = `socialIdentity:${scope}:privacy:${source.id}`;
    // Map operations outside the storage lock, then compare the source snapshot
    // under all four queue locks before committing. A changed source is retried.
    for (let attempt = 0; attempt < 3; attempt++) {
      const journal = await readState<VisitJournalState>(sourceVisits),
        privacy = parsePrivacyRestrictions(await readState(sourcePrivacy));
      if (journal) parseVisitJournal(journal);
      if (!journal && !privacy.length) break;
      const operations = mergedJournalOperations(journal, privacy),
        mappings: Awaited<ReturnType<SocialAuthRuntime['mapMergedOperations']>> = [];
      for (let offset = 0; offset < operations.length; offset += 200)
        mappings.push(
          ...(await runtime.mapMergedOperations(source.id, operations.slice(offset, offset + 200))),
        );
      let changed = false;
      await socialQueueLocks(
        [sourceVisits, sourcePrivacy, targetVisits, targetPrivacy],
        async () => {
          if (
            JSON.stringify(await readState(sourceVisits)) !== JSON.stringify(journal) ||
            JSON.stringify((await readState(sourcePrivacy)) ?? []) !== JSON.stringify(privacy)
          ) {
            changed = true;
            return;
          }
          const next = mergedLocalJournal(
            await readState(targetVisits),
            journal ?? {
              version: 1,
              revision: 0,
              entries: [],
              pending: [],
              ready: true,
              saving: false,
              syncing: false,
              error: '',
            },
            privacy,
            (await readState<PrivacyRestriction[]>(targetPrivacy)) ?? [],
            mappings,
            revision,
            source.mergedAt,
          );
          await verified(targetPrivacy, next.privacy);
          await verified(targetVisits, next.journal);
          // Clear only after both canonical queues have verified durable copies.
          // Repeating a partially committed copy is idempotent by mapped IDs.
          await verified(sourcePrivacy, []);
          await verified(sourceVisits, null);
        },
      );
      if (!changed) break;
      if (attempt === 2)
        throw Error(
          'The old device journal changed during merge recovery. Retry when its pending work is stable.',
        );
    }
  }
}
async function verified(key: string, value: unknown) {
  await writeState(key, value);
  if (JSON.stringify(await readState(key)) !== JSON.stringify(value))
    throw Error('Merged local work could not be saved. The original copy is preserved.');
}
