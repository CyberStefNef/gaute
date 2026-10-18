// Explicit one-off maintenance. No automatic merge-by-name policy is installed.
import { DatabaseSync, backup } from 'node:sqlite';
import { cleanupMembers } from '../server/queue/member-cleanup';
import type { Metadata } from '../server/queue/queue';
import type { SharedItem } from '../src/lib/shared-protocol';
const filename = process.argv[2];
if (!filename)
  throw new Error('Usage: cleanup-group-members-once <database> [--apply <backup-file>]');
const apply = process.argv[3] === '--apply',
  backupFile = process.argv[4];
const db = new DatabaseSync(filename, { readOnly: !apply });
if (apply) {
  if (!backupFile) throw new Error('An exclusive backup filename is required');
  await backup(db, backupFile);
  db.exec('BEGIN IMMEDIATE');
}
const summary = {
  groupsChanged: 0,
  registrationsRemoved: 0,
  itemsUpdated: 0,
  roundQueuesUpdated: 0,
  totalsPreserved: true,
  applied: apply,
};
const total = (counts: Record<string, number> | undefined) =>
  Object.values(counts || {}).reduce((sum, n) => sum + n, 0);
try {
  for (const row of db.prepare('SELECT id,metadata FROM shared_queues').all()) {
    const groupId = String(row.id),
      metadata = JSON.parse(String(row.metadata)) as Metadata;
    const items = db
      .prepare('SELECT value FROM shared_items WHERE queue_id=?')
      .all(groupId)
      .map((row) => JSON.parse(String(row.value)) as SharedItem);
    const beerTotal = items.reduce((sum, item) => sum + total(item.beerCounts), 0),
      roundTotal = total(metadata.paymentRounds?.counts);
    const result = cleanupMembers(metadata, items);
    if (!result.removed) continue;
    if (
      beerTotal !== items.reduce((sum, item) => sum + total(item.beerCounts), 0) ||
      roundTotal !== total(metadata.paymentRounds?.counts)
    )
      throw Error('Totals changed; cleanup aborted');
    const names = metadata.members.map((x) =>
      x.name.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase(),
    );
    if (new Set(names).size !== names.length) throw Error('Duplicate names remain');
    if (
      metadata.paymentRounds &&
      new Set(metadata.paymentRounds.order).size !== metadata.paymentRounds.order.length
    )
      throw Error('Duplicate payer remains');
    summary.groupsChanged++;
    summary.registrationsRemoved += result.removed;
    summary.itemsUpdated += result.changedItemIds.length;
    if (metadata.paymentRounds) summary.roundQueuesUpdated++;
    if (apply) {
      db.prepare(
        'UPDATE shared_queues SET metadata=?,revision=revision+1,updated_at=? WHERE id=?',
      ).run(JSON.stringify(metadata), new Date().toISOString(), groupId);
      for (const item of items)
        if (result.changedItemIds.includes(item.id))
          db.prepare('UPDATE shared_items SET value=? WHERE queue_id=? AND id=?').run(
            JSON.stringify(item),
            groupId,
            item.id,
          );
    }
  }
  if (apply) db.exec('COMMIT');
  console.log(JSON.stringify(summary));
} catch (error) {
  if (apply) db.exec('ROLLBACK');
  throw error;
} finally {
  db.close();
}
