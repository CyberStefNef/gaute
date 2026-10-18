import { backup } from 'node:sqlite';
import path from 'node:path';
import { db, catalogue, dataDir } from '../server/db';
import { writeCatalogueFiles } from '../server/catalogue-files';
async function main() {
  const integrity = db.prepare('PRAGMA integrity_check').get();
  if (integrity?.integrity_check !== 'ok' || db.prepare('PRAGMA foreign_key_check').all().length)
    throw new Error('Database integrity check failed');
  await backup(db, path.join(dataDir, 'catalogue.sqlite'));
  writeCatalogueFiles(catalogue());
  console.log('Standalone SQLite snapshot and offline app catalogue saved.');
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
