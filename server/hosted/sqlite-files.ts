import { chmodSync, chownSync, existsSync, mkdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { CatalogueContributions } from './catalogue-contributions';
import { PriceProposals } from './price-proposals';
import type { SqlDatabase } from './sql';

function sqliteFile(file: string): SqlDatabase {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;');
  return {
    exec: (sql) => db.exec(sql),
    prepare: (sql) => db.prepare(sql),
    transaction(action) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const result = action();
        db.exec('COMMIT');
        return result;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    close: () => db.close(),
  };
}
export function openPriceProposals(dataDir: string) {
  mkdirSync(dataDir, { recursive: true });
  return new PriceProposals(sqliteFile(path.join(dataDir, 'price-proposals.sqlite')));
}
export function openCatalogueContributions(dataDir: string) {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const databaseFile = path.join(dataDir, 'catalogue-contributions.sqlite');
  const owner = statSync(existsSync(databaseFile) ? databaseFile : dataDir);
  const store = new CatalogueContributions(sqliteFile(databaseFile));
  for (const suffix of ['', '-wal', '-shm']) {
    const file = databaseFile + suffix;
    if (existsSync(file)) {
      // The root publisher may create WAL files while the API is stopped.
      // Preserve the service account's ownership when it starts again.
      if (process.getuid?.() === 0) chownSync(file, owner.uid, owner.gid);
      chmodSync(file, 0o600);
    }
  }
  return store;
}
