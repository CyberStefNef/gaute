import type { DatabaseSync } from 'node:sqlite';
import { beerNameKey, resolveBeer, reviewedBeerTypes } from '../src/lib/beers';
import type { BeerType } from '../src/lib/domain';

export function registerBeer(db: DatabaseSync, menuName: string): string | null {
  const beer = resolveBeer(menuName);
  if (!beer) return null;
  const key = beerNameKey(menuName);
  const existing = db
    .prepare('SELECT beer_type_id FROM beer_aliases WHERE alias_key=?')
    .get(key) as { beer_type_id: string } | undefined;
  if (existing) return existing.beer_type_id;
  db.prepare(
    'INSERT INTO beer_types(id,canonical_name) VALUES(?,?) ON CONFLICT(id) DO NOTHING',
  ).run(beer.id, beer.name);
  db.prepare('INSERT INTO beer_aliases(alias_key,menu_name,beer_type_id) VALUES(?,?,?)').run(
    key,
    menuName,
    beer.id,
  );
  return beer.id;
}

/** Additive and transactional: retain every raw observation and its price. */
export function migrateBeerTypes(db: DatabaseSync): void {
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS beer_types(id TEXT PRIMARY KEY,canonical_name TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS beer_aliases(alias_key TEXT PRIMARY KEY,menu_name TEXT NOT NULL,beer_type_id TEXT NOT NULL REFERENCES beer_types(id));
      CREATE INDEX IF NOT EXISTS beer_aliases_type ON beer_aliases(beer_type_id);`);
    const columns = db.prepare('PRAGMA table_info(offers)').all();
    if (!columns.some((column) => column.name === 'beer_type_id'))
      db.exec('ALTER TABLE offers ADD COLUMN beer_type_id TEXT REFERENCES beer_types(id)');
    db.exec('CREATE INDEX IF NOT EXISTS offers_beer_type ON offers(beer_type_id)');
    for (const beer of reviewedBeerTypes) {
      db.prepare(
        'INSERT INTO beer_types(id,canonical_name) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET canonical_name=excluded.canonical_name',
      ).run(beer.id, beer.name);
      for (const alias of [beer.name, ...beer.aliases]) {
        db.prepare(`INSERT INTO beer_aliases(alias_key,menu_name,beer_type_id) VALUES(?,?,?)
          ON CONFLICT(alias_key) DO UPDATE SET beer_type_id=excluded.beer_type_id`).run(
          beerNameKey(alias),
          alias,
          beer.id,
        );
      }
    }
    // Re-resolve on each migration so a reviewed spelling correction also fixes
    // earlier automatically named records. IDs/prices/evidence remain intact.
    const update = db.prepare('UPDATE offers SET beer_type_id=? WHERE id=?');
    for (const row of db.prepare('SELECT id,beer FROM offers').all()) {
      const raw = String(row.beer),
        resolved = resolveBeer(raw);
      if (resolved && reviewedBeerTypes.some((beer) => beer.id === resolved.id)) {
        db.prepare(
          'INSERT INTO beer_aliases(alias_key,menu_name,beer_type_id) VALUES(?,?,?) ON CONFLICT(alias_key) DO UPDATE SET beer_type_id=excluded.beer_type_id',
        ).run(beerNameKey(raw), raw, resolved.id);
      }
      update.run(registerBeer(db, raw), String(row.id));
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function databaseBeerTypes(db: DatabaseSync): BeerType[] {
  const aliases = new Map<string, string[]>();
  for (const row of db
    .prepare('SELECT beer_type_id,menu_name FROM beer_aliases ORDER BY menu_name')
    .all()) {
    const id = String(row.beer_type_id),
      labels = aliases.get(id) || [];
    labels.push(String(row.menu_name));
    aliases.set(id, labels);
  }
  return db
    .prepare('SELECT id,canonical_name FROM beer_types ORDER BY canonical_name')
    .all()
    .map((row) => ({
      id: String(row.id),
      name: String(row.canonical_name),
      aliases: (aliases.get(String(row.id)) || []).filter((alias) => alias !== row.canonical_name),
    }));
}
