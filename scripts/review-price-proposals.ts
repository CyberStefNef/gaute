// Run on the host with its persistent GAUTE_DATA_DIR. No public review endpoint.
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { hostedConfig } from '../server/hosted';

const [command = 'list', id, status] = process.argv.slice(2);
if (
  command !== 'list' &&
  (command !== 'resolve' || !id || !['verified', 'rejected'].includes(status))
)
  throw Error('Usage: review-price-proposals.ts list | resolve <id> <verified|rejected>');
const db = new DatabaseSync(path.join(hostedConfig().dataDir, 'price-proposals.sqlite'), {
  open: true,
});
try {
  if (command === 'list')
    console.log(
      JSON.stringify(
        db
          .prepare(
            "SELECT * FROM price_proposals WHERE status = 'pending' ORDER BY created_at LIMIT 500",
          )
          .all(),
        null,
        2,
      ),
    );
  else {
    const result = db
      .prepare("UPDATE price_proposals SET status = ? WHERE id = ? AND status = 'pending'")
      .run(status, id);
    if (result.changes !== 1) throw Error('Pending proposal not found');
    console.log('Proposal marked ' + status);
  }
} finally {
  db.close();
}
