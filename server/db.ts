import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, copyFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import type { Catalogue, Venue } from '../src/lib/domain';
import { canonicalBeerCatalogue } from '../src/lib/beers';
import { databaseBeerTypes, migrateBeerTypes, registerBeer } from './beer-types';
import { publicOffer } from '../src/lib/public-prices';
export const dataDir = process.env.PILS_DATA_DIR || path.resolve('data');
mkdirSync(dataDir, { recursive: true });
const runtimeFile = path.join(dataDir, 'pils.sqlite'),
  seedFile = path.join(dataDir, 'catalogue.sqlite');
if (!existsSync(runtimeFile) && existsSync(seedFile)) copyFileSync(seedFile, runtimeFile);
export const db = new DatabaseSync(runtimeFile);
db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS venues(id TEXT PRIMARY KEY,name TEXT NOT NULL,address TEXT NOT NULL,latitude REAL,longitude REAL,menu_url TEXT,menu_status TEXT,menu_checked_at TEXT);
CREATE TABLE IF NOT EXISTS offers(id TEXT PRIMARY KEY,venue_id TEXT NOT NULL REFERENCES venues(id),beer TEXT NOT NULL,price REAL NOT NULL CHECK(price>0),ml INTEGER NOT NULL CHECK(ml>0),checked_at TEXT NOT NULL,condition TEXT NOT NULL,source TEXT NOT NULL,source_kind TEXT NOT NULL CHECK(source_kind IN ('guide','menu')));
CREATE INDEX IF NOT EXISTS offers_venue ON offers(venue_id);
CREATE TABLE IF NOT EXISTS fetches(url TEXT PRIMARY KEY,fetched_at TEXT NOT NULL,sha256 TEXT NOT NULL,status INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS menu_reviews(id TEXT PRIMARY KEY,venue_id TEXT NOT NULL REFERENCES venues(id),official_url TEXT NOT NULL,status TEXT NOT NULL,observed_at TEXT NOT NULL,notes TEXT NOT NULL,evidence_path TEXT,observations TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS venue_discoveries(source_id TEXT PRIMARY KEY,venue_id TEXT NOT NULL REFERENCES venues(id),discovery_url TEXT NOT NULL,website TEXT,menu_url TEXT,opening_hours TEXT,discovered_at TEXT NOT NULL,review_status TEXT NOT NULL DEFAULT 'pending',license TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS discoveries_venue ON venue_discoveries(venue_id);
CREATE TABLE IF NOT EXISTS venue_facts(venue_id TEXT NOT NULL REFERENCES venues(id),field TEXT NOT NULL,value TEXT NOT NULL,source TEXT NOT NULL,source_kind TEXT NOT NULL CHECK(source_kind IN ('official','listing','osm')),checked_at TEXT NOT NULL,notes TEXT NOT NULL DEFAULT '',PRIMARY KEY(venue_id,field,source));
CREATE TABLE IF NOT EXISTS venue_checks(venue_id TEXT NOT NULL REFERENCES venues(id),source TEXT NOT NULL,source_kind TEXT NOT NULL,checked_at TEXT NOT NULL,status TEXT NOT NULL,notes TEXT NOT NULL,PRIMARY KEY(venue_id,source,checked_at));
`);
migrateBeerTypes(db);
export function saveVenue(v: Venue) {
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(
      `INSERT INTO venues(id,name,address,latitude,longitude) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,address=excluded.address,latitude=excluded.latitude,longitude=excluded.longitude`,
    ).run(v.id, v.name, v.address, v.latitude, v.longitude);
    db.prepare("DELETE FROM offers WHERE venue_id=? AND source_kind='guide'").run(v.id);
    const put = db.prepare(
      'INSERT OR REPLACE INTO offers(id,venue_id,beer,price,ml,checked_at,condition,source,source_kind,beer_type_id) VALUES(?,?,?,?,?,?,?,?,?,?)',
    );
    for (const o of v.offers)
      put.run(
        o.id,
        v.id,
        o.menuBeer || o.beer,
        o.price,
        o.ml,
        o.checkedAt,
        o.condition,
        o.source || '',
        o.sourceKind === 'menu' ? 'menu' : 'guide',
        registerBeer(db, o.menuBeer || o.beer),
      );
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
export function catalogue(): Catalogue {
  // Keep raw imports for audit, but do not ship clearly out-of-area guide entries as Oslo venues.
  const venues = db.prepare('SELECT * FROM venues ORDER BY name').all() as Record<
    string,
    unknown
  >[];
  const offerRows = db.prepare('SELECT * FROM offers').all() as Record<string, unknown>[];
  const groups = new Map<string, Venue['offers']>();
  for (const r of offerRows) {
    const id = String(r.venue_id);
    const group = groups.get(id) || [];
    group.push(
      publicOffer({
        id: String(r.id),
        beer: String(r.beer),
        ...(r.beer_type_id ? { beerTypeId: String(r.beer_type_id) } : {}),
        price: Number(r.price),
        ml: Number(r.ml),
        checkedAt: String(r.checked_at),
        condition: String(r.condition),
        source: String(r.source) || undefined,
        sourceKind: r.source_kind as 'guide' | 'menu',
      }),
    );
    groups.set(id, group);
  }
  const reviews = db
    .prepare('SELECT * FROM menu_reviews ORDER BY observed_at DESC')
    .all() as Record<string, unknown>[];
  const discoveries = db
    .prepare('SELECT * FROM venue_discoveries ORDER BY discovered_at DESC,source_id')
    .all() as Record<string, unknown>[];
  const factRows = db
    .prepare(
      "SELECT * FROM venue_facts ORDER BY CASE source_kind WHEN 'official' THEN 0 WHEN 'listing' THEN 1 ELSE 2 END,julianday(checked_at) DESC,source",
    )
    .all() as Record<string, unknown>[];
  const facts = new Map<string, Map<string, Record<string, unknown>>>();
  for (const fact of factRows) {
    const id = String(fact.venue_id),
      group = facts.get(id) || new Map();
    if (!group.has(String(fact.field))) group.set(String(fact.field), fact);
    facts.set(id, group);
  }
  return canonicalBeerCatalogue({
    beerTypes: databaseBeerTypes(db),
    fetchedAt: String(
      (
        db.prepare("SELECT value FROM meta WHERE key='lastSync'").get() as
          | { value: string }
          | undefined
      )?.value || new Date().toISOString(),
    ),
    source:
      'Independent venue reviews, imported historical observations, published opening hours and OpenStreetMap discovery',
    venues: venues
      .map((r) => {
        const id = String(r.id),
          review = reviews.find((x) => String(x.venue_id) === id),
          discovery = discoveries.find((x) => String(x.venue_id) === id),
          verified = facts.get(id);
        const value = <T>(field: string, fallback: T): T => {
          const fact = verified?.get(field);
          return fact ? (JSON.parse(String(fact.value)) as T) : fallback;
        };
        const hours = verified?.get('openingHours');
        const operation = verified?.get('operation'),
          status = operation ? (JSON.parse(String(operation.value)) as string) : undefined;
        const offersWithheld = status === 'closed' || status === 'replaced';
        const notices = factRows
          .filter((f) => String(f.venue_id) === id && f.field === 'notice')
          .map((f) => ({
            text: JSON.parse(String(f.value)) as string,
            source: String(f.source),
            checkedAt: String(f.checked_at),
          }));
        if (offersWithheld && operation) {
          const prior = notices.find((n) => n.source === String(operation.source));
          if (prior) {
            if (!prior.text.includes(String(operation.notes)))
              prior.text += '\n\n' + String(operation.notes);
          } else
            notices.push({
              text: String(operation.notes),
              source: String(operation.source),
              checkedAt: String(operation.checked_at),
            });
        }
        return {
          id,
          name: value('name', String(r.name)),
          address: value('address', String(r.address)),
          latitude: value('latitude', r.latitude as number | null),
          longitude: value('longitude', r.longitude as number | null),
          offers: offersWithheld ? [] : groups.get(id) || [],
          menuUrl: r.menu_url as string | undefined,
          menuStatus: r.menu_status as string | undefined,
          menuCheckedAt: r.menu_checked_at as string | undefined,
          reviewNotes: review?.notes as string | undefined,
          discoveryUrl: discovery?.discovery_url as string | undefined,
          discoveryWebsite: discovery?.website as string | undefined,
          discoveryMenuUrl: discovery?.menu_url as string | undefined,
          discoveryReviewStatus: discovery
            ? review
              ? ('reviewed' as const)
              : ('pending' as const)
            : undefined,
          website: value('website', undefined as string | undefined),
          notices,
          openingHours: hours
            ? {
                text: JSON.parse(String(hours.value)) as string,
                source: String(hours.source),
                sourceKind: hours.source_kind as 'official' | 'listing' | 'osm',
                checkedAt: String(hours.checked_at),
                notes: String(hours.notes) || undefined,
              }
            : discovery?.opening_hours
              ? {
                  text: String(discovery.opening_hours),
                  source: String(discovery.discovery_url),
                  sourceKind: 'osm' as const,
                  checkedAt: String(discovery.discovered_at),
                  notes: 'Imported OpenStreetMap hours; not confirmed by the venue.',
                }
              : undefined,
        };
      })
      .filter(
        (v) =>
          v.latitude === null ||
          v.longitude === null ||
          (v.latitude >= 59.75 &&
            v.latitude <= 60.25 &&
            v.longitude >= 10.35 &&
            v.longitude <= 11.15),
      ),
  });
}
