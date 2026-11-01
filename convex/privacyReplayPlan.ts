import type { Doc } from './_generated/dataModel';
type Entry = Omit<Doc<'privacyLedger'>, '_id' | '_creationTime'>;
export function privacyReplayPlan(records: Entry[]) {
  const aliases = new Map<string, string>();
  for (const row of records)
    if (row.kind === 'merge') {
      if (!row.otherId || row.otherId === row.ownerId)
        throw Error('Invalid merge ownership in the privacy checkpoint.');
      const old = aliases.get(row.ownerId);
      if (old && old !== row.otherId)
        throw Error('Conflicting merge ownership requires operator reconciliation.');
      aliases.set(row.ownerId, row.otherId);
    }
  const canonical = (source: string) => {
    let id = source;
    const seen = new Set<string>();
    while (aliases.has(id)) {
      if (seen.has(id) || seen.size >= 100)
        throw Error('Cyclic merge ownership in the privacy checkpoint.');
      seen.add(id);
      id = aliases.get(id)!;
    }
    return id;
  };
  const deleted = new Set(
    records.filter((row) => row.kind === 'delete').map((row) => canonical(row.ownerId)),
  );
  const deletionRecords = new Map<string, Entry>();
  for (const row of records.filter((row) => row.kind === 'delete'))
    deletionRecords.set(row.ownerId, row);
  for (const [owner] of aliases)
    if (deleted.has(canonical(owner))) {
      const parent = records.find(
        (row) => row.kind === 'delete' && canonical(row.ownerId) === canonical(owner),
      )!;
      deletionRecords.set(owner, { ...parent, ownerId: owner as Entry['ownerId'] });
    }
  for (const owner of deleted)
    if (!deletionRecords.has(owner)) {
      const parent = records.find(
        (row) => row.kind === 'delete' && canonical(row.ownerId) === owner,
      )!;
      deletionRecords.set(owner, { ...parent, ownerId: owner as Entry['ownerId'] });
    }
  const deletedClosure = new Set(deletionRecords.keys());
  // Resolve all merge ownership before deleting: a pre-merge backup cannot keep
  // the original profile alive after the canonical merged profile was erased.
  const deletes = [...deletionRecords.values()];
  const merges = records.filter(
    (row) => row.kind === 'merge' && !deleted.has(canonical(row.ownerId)),
  );
  const restrictions = records.filter(
    (row) => !['delete', 'merge'].includes(row.kind) && !deleted.has(canonical(row.ownerId)),
  );
  return {
    operations: [...deletes, ...merges, ...restrictions],
    deletedClosure: [...deletedClosure],
  };
}
