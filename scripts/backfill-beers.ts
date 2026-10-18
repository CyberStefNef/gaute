import { backup, DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import path from 'node:path';
import { migrateBeerTypes, registerBeer, databaseBeerTypes } from '../server/beer-types';
import { withExpansion } from '../src/lib/catalogue';
import type { Catalogue } from '../src/lib/domain';

async function main() {
  const root = process.env.PILS_DATA_DIR || path.resolve('data');
  const source = JSON.parse(readFileSync('src/data/oslo.json', 'utf8')) as Catalogue;
  const all = withExpansion(source);
  const menuNames = [
    ...new Set(
      all.venues.flatMap((venue) => venue.offers.map((offer) => offer.menuBeer || offer.beer)),
    ),
  ];
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  mkdirSync('output', { recursive: true });
  let beerTypes = all.beerTypes;
  for (const name of ['pils.sqlite', 'catalogue.sqlite']) {
    const file = path.join(root, name);
    if (!existsSync(file)) continue;
    const db = new DatabaseSync(file);
    try {
      db.exec('PRAGMA foreign_keys=ON');
      const before = db
        .prepare(
          'SELECT id,venue_id,beer,price,ml,checked_at,condition,source,source_kind FROM offers ORDER BY id',
        )
        .all();
      const backupFile = path.resolve('output', 'before-beer-types-' + stamp + '-' + name);
      await backup(db, backupFile);
      migrateBeerTypes(db);
      db.exec('BEGIN IMMEDIATE');
      try {
        for (const menuName of menuNames) registerBeer(db, menuName);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      const after = db
        .prepare(
          'SELECT id,venue_id,beer,price,ml,checked_at,condition,source,source_kind FROM offers ORDER BY id',
        )
        .all();
      if (JSON.stringify(after) !== JSON.stringify(before))
        throw new Error('Original offer observations changed');
      if (
        db.prepare('PRAGMA foreign_key_check').all().length ||
        db.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok'
      )
        throw new Error('Beer migration integrity check failed');
      const checkpoint = db.prepare('PRAGMA wal_checkpoint(FULL)').get();
      if (checkpoint?.busy) throw new Error('Could not checkpoint migrated catalogue: ' + file);
      beerTypes = databaseBeerTypes(db);
      console.log(
        JSON.stringify({
          file,
          originalOffers: before.length,
          beerTypes: beerTypes.length,
          aliases: db.prepare('SELECT count(*) n FROM beer_aliases').get()?.n,
          backupFile,
        }),
      );
    } finally {
      db.close();
    }
  }
  const catalogue = withExpansion({ ...source, beerTypes });
  const file = 'src/data/catalogue.json';
  writeFileSync(file + '.tmp', JSON.stringify(catalogue));
  renameSync(file + '.tmp', file);
  console.log(
    JSON.stringify({
      venues: catalogue.venues.length,
      offers: catalogue.venues.reduce((sum, venue) => sum + venue.offers.length, 0),
      exportedBeerTypes: catalogue.beerTypes?.length,
    }),
  );
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
