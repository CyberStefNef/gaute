import { existsSync, mkdirSync, readdirSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync, backup } from 'node:sqlite';

const source = path.join(
  process.env.GAUTE_DATA_DIR || '/var/lib/gaute/data',
  'price-proposals.sqlite',
);
if (existsSync(source)) {
  const directory = '/var/lib/gaute/backups/price-proposals';
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(source, { readOnly: true });
  try {
    // SQLite backup includes committed WAL contents while the service stays online.
    await backup(db, path.join(directory, new Date().toISOString().slice(0, 10) + '.sqlite'));
  } finally {
    db.close();
  }
  const copies = readdirSync(directory)
    .filter((name) => /^\d{4}-\d{2}-\d{2}\.sqlite$/.test(name))
    .sort();
  for (const name of copies.slice(0, -14)) unlinkSync(path.join(directory, name));
}
