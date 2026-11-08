import { existsSync, mkdirSync, readdirSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync, backup } from 'node:sqlite';

for (const name of ['price-proposals', 'catalogue-contributions']) {
  const source = path.join(process.env.GAUTE_DATA_DIR || '/var/lib/gaute/data', name + '.sqlite');
  if (!existsSync(source)) continue;
  const directory = '/var/lib/gaute/backups/' + name;
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(source, { readOnly: true });
  try {
    await backup(db, path.join(directory, new Date().toISOString().slice(0, 10) + '.sqlite'));
  } finally {
    db.close();
  }
  const copies = readdirSync(directory)
    .filter((name) => /^\d{4}-\d{2}-\d{2}\.sqlite$/.test(name))
    .sort();
  for (const name of copies.slice(0, -14)) unlinkSync(path.join(directory, name));
}
