import { DatabaseSync } from 'node:sqlite';
import { mkdirSync,copyFileSync,existsSync } from 'node:fs';
import path from 'node:path';
import type { Catalogue, Venue } from '../src/lib/domain';
export const dataDir = process.env.PILS_DATA_DIR || path.resolve('data');
mkdirSync(dataDir,{recursive:true});
const runtimeFile=path.join(dataDir,'pils.sqlite'),seedFile=path.join(dataDir,'catalogue.sqlite');
if(!existsSync(runtimeFile)&&existsSync(seedFile))copyFileSync(seedFile,runtimeFile);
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
`);
export function saveVenue(v: Venue) {
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(`INSERT INTO venues(id,name,address,latitude,longitude) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,address=excluded.address,latitude=excluded.latitude,longitude=excluded.longitude`).run(v.id,v.name,v.address,v.latitude,v.longitude);
    db.prepare("DELETE FROM offers WHERE venue_id=? AND source_kind='guide'").run(v.id);
    const put=db.prepare('INSERT OR REPLACE INTO offers VALUES(?,?,?,?,?,?,?,?,?)');
    for (const o of v.offers) put.run(o.id,v.id,o.beer,o.price,o.ml,o.checkedAt,o.condition,o.source,o.sourceKind);
    db.exec('COMMIT');
  } catch(e) { db.exec('ROLLBACK');throw e; }
}
export function catalogue(): Catalogue {
  // Keep raw imports for audit, but do not ship clearly out-of-area guide entries as Oslo venues.
  const venues=db.prepare('SELECT * FROM venues WHERE latitude IS NULL OR longitude IS NULL OR (latitude BETWEEN 59.75 AND 60.25 AND longitude BETWEEN 10.35 AND 11.15) ORDER BY name').all() as Record<string,unknown>[];
  const offerRows=db.prepare('SELECT * FROM offers').all() as Record<string,unknown>[];
  const groups=new Map<string,Venue['offers']>();
  for (const r of offerRows) { const id=String(r.venue_id);const group=groups.get(id)||[];group.push({id:String(r.id),beer:String(r.beer),price:Number(r.price),ml:Number(r.ml),checkedAt:String(r.checked_at),condition:String(r.condition),source:String(r.source),sourceKind:r.source_kind as 'guide'|'menu'});groups.set(id,group); }
  const reviews=db.prepare('SELECT * FROM menu_reviews ORDER BY observed_at DESC').all() as Record<string,unknown>[];
  const discoveries=db.prepare('SELECT * FROM venue_discoveries ORDER BY discovered_at DESC,source_id').all() as Record<string,unknown>[];
  return {fetchedAt:String((db.prepare("SELECT value FROM meta WHERE key='lastSync'").get() as {value:string}|undefined)?.value || new Date().toISOString()),source:'Pilsguiden baseline, independent venue menu reviews and OpenStreetMap discovery',venues:venues.map(r=>{const review=reviews.find(x=>String(x.venue_id)===String(r.id));const discovery=discoveries.find(x=>String(x.venue_id)===String(r.id));return {id:String(r.id),name:String(r.name),address:String(r.address),latitude:r.latitude as number|null,longitude:r.longitude as number|null,offers:groups.get(String(r.id))||[],menuUrl:r.menu_url as string|undefined,menuStatus:r.menu_status as string|undefined,menuCheckedAt:r.menu_checked_at as string|undefined,evidenceUrl:review?.evidence_path?'https://stef-laptop.tail2c84a9.ts.net:8443/evidence/'+review.evidence_path:undefined,reviewNotes:review?.notes as string|undefined,discoveryUrl:discovery?.discovery_url as string|undefined,discoveryWebsite:discovery?.website as string|undefined,discoveryMenuUrl:discovery?.menu_url as string|undefined,discoveryReviewStatus:discovery?(review?'reviewed':'pending'):undefined};})};
}
