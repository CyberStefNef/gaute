import { parseVisitJournal } from './social-visit-journal';
import { parsePrivacyRestrictions } from './social-privacy-queue';
import type { VisitJournalState, VisitOperation, CachedVisit } from './social-visit-journal';
import type { PrivacyRestriction } from './social-privacy-queue';
type Journal = Pick<
  VisitJournalState,
  'version' | 'revision' | 'entries' | 'pending' | 'audiencePreference'
>;
type Mapping = {
  operationId: string;
  mapped: string;
  namespace?: string;
  removed: boolean;
  applied?: boolean;
  visit?: CachedVisit | null;
};
const operation = (row: VisitOperation) =>
  row.kind === 'create' ? row.input.operationId : row.operationId;
export function mergedLocalJournal(
  target: Journal | null,
  source: Journal,
  sourcePrivacy: PrivacyRestriction[],
  targetPrivacy: PrivacyRestriction[],
  mappings: Mapping[],
  revision: number,
  endedAt: number,
) {
  target = target ? parseVisitJournal(target) : null;
  source = parseVisitJournal(source);
  sourcePrivacy = parsePrivacyRestrictions(sourcePrivacy);
  targetPrivacy = parsePrivacyRestrictions(targetPrivacy);
  const byId = new Map(mappings.map((row) => [row.operationId, row]));
  const map = (id: string) => {
    const row = byId.get(id);
    if (!row) throw Error('Every original operation must be reconciled before moving local work.');
    return row;
  };
  const pending: VisitOperation[] = (target?.pending ?? []).map((row) =>
    row.kind === 'create' && row.input.occurredAt <= endedAt
      ? {
          kind: 'end',
          operationId: row.input.operationId,
          endedAt,
          creation: { input: row.input, venueName: row.venueName },
        }
      : row,
  );
  for (const row of source.pending) {
    const mapped = map(operation(row));
    if ((mapped.removed || mapped.applied) && row.kind === 'create') continue;
    if (pending.some((other) => operation(other) === mapped.mapped)) continue;
    if (row.kind === 'create') {
      // End before private creation. An old offline arrival must never replace
      // a newer status/presence from the canonical owner's other device.
      pending.push({
        kind: 'end',
        operationId: mapped.mapped,
        endedAt,
        creation: { input: { ...row.input, operationId: mapped.mapped }, venueName: row.venueName },
      });
    } else {
      const { creation, ...negative } = row;
      pending.push({
        ...negative,
        operationId: mapped.mapped,
        ...(creation && !mapped.applied
          ? {
              creation: {
                ...creation,
                input: { ...creation.input, operationId: mapped.mapped },
              },
            }
          : {}),
      });
    }
  }
  if (
    pending.length > 200 ||
    pending.filter((row) => row.kind === 'create' || Boolean(row.creation)).length > 100
  )
    throw Error(
      'Review the canonical profile’s pending work before combining another local journal.',
    );
  const entries = new Map(
    (target?.entries ?? []).map((row) => [
      row.operationId,
      row.occurredAt <= endedAt
        ? { ...row, audience: 'private' as const, endedAt: row.endedAt ?? endedAt }
        : row,
    ]),
  );
  for (const row of mappings)
    if (row.visit && !row.removed && !entries.has(row.mapped))
      entries.set(row.mapped, { ...row.visit, audience: 'private' });
  const removed = new Set<string>();
  for (const row of source.entries) {
    const mapped = map(row.operationId);
    if (mapped.removed) {
      removed.add(mapped.mapped);
      continue;
    }
    if (!entries.has(mapped.mapped))
      entries.set(mapped.mapped, {
        ...row,
        operationId: mapped.mapped,
        audience: 'private',
        endedAt: row.endedAt ?? endedAt,
      });
  }
  for (const id of removed) entries.delete(id);
  const privacy = [...targetPrivacy];
  for (const row of sourcePrivacy) {
    const op = map(row.operationId),
      operationId = op.namespace ?? op.mapped;
    if (!privacy.some((other) => other.operationId === operationId))
      privacy.push({
        ...row,
        operationId,
        ...(row.targetOperationId
          ? {
              targetOperationId:
                map(row.targetOperationId).namespace ?? map(row.targetOperationId).mapped,
            }
          : {}),
      });
  }
  if (privacy.length > 100)
    throw Error('Apply pending privacy restrictions before combining another device journal.');
  return {
    journal: parseVisitJournal({
      version: 1 as const,
      revision: Math.max(target?.revision ?? 0, revision),
      entries: [...entries.values()]
        .sort((a: CachedVisit, b) => b.occurredAt - a.occurredAt)
        .slice(0, 500),
      pending,
      audiencePreference: 'private' as const,
    }),
    privacy: parsePrivacyRestrictions(privacy),
  };
}
export function mergedJournalOperations(journal: Journal | null, privacy: PrivacyRestriction[]) {
  return [
    ...new Set([
      ...(journal?.entries ?? []).map((row) => row.operationId),
      ...(journal?.pending ?? []).map(operation),
      ...privacy.flatMap((row) => [
        row.operationId,
        ...(row.targetOperationId ? [row.targetOperationId] : []),
      ]),
    ]),
  ];
}
