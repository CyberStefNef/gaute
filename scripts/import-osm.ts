import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { db, catalogue } from '../server/db';
import { distanceKm } from '../src/lib/domain';
import { writeCatalogueFiles } from '../server/catalogue-files';

type Candidate = {
  osmId: string;
  name: string;
  latitude: number;
  longitude: number;
  address: string;
  website: string | null;
  menuUrl: string | null;
  openingHours: string | null;
  source: string;
};
type DiscoveryFile = { source: string; license: string; venues: Candidate[] };
type Existing = {
  id: string;
  name: string;
  address: string;
  latitude: number | null;
  longitude: number | null;
};
const normalized = (s: string) =>
  s
    .toLowerCase()
    .replace(/ø/g, 'o')
    .replace(/æ/g, 'ae')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
const nameTokens = (s: string) =>
  s
    .toLowerCase()
    .replace(/ø/g, 'o')
    .replace(/æ/g, 'ae')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/)
    .filter(
      (x) =>
        x &&
        !['the', 'oslo', 'bar', 'pub', 'restaurant', 'cafe', 'sportsbar', 'sportspub'].includes(x),
    );
const street = (s: string) =>
  normalized(
    s
      .split(',')[0]
      .replace(/\b\d{4}\b.*$/, '')
      .replace(/\boslo\b/gi, ''),
  );
function nearby(a: Candidate, b: Existing) {
  return b.latitude !== null && b.longitude !== null
    ? distanceKm(a, { latitude: b.latitude, longitude: b.longitude }) * 1000
    : Infinity;
}
function nameSimilarity(a: string, b: string) {
  if (normalized(a) === normalized(b)) return 1;
  const aa = nameTokens(a),
    bb = nameTokens(b);
  if (!aa.length || !bb.length) return 0;
  const shared = aa.filter((x) => bb.includes(x)).length;
  return shared / Math.max(aa.length, bb.length);
}
function sameLocalName(a: string, b: string) {
  const aa = nameTokens(a).filter((x) => x !== 'og'),
    bb = nameTokens(b).filter((x) => x !== 'og');
  if (!aa.length || !bb.length) return false;
  // Keep separately named floors/terraces as distinct venues even in the same building.
  if (['rooftop', 'terrasse', 'terrace'].some((x) => aa.includes(x) !== bb.includes(x)))
    return false;
  return aa.every((x) => bb.includes(x)) || bb.every((x) => aa.includes(x));
}
const localAliases: Record<string, string> = {
  vineriaventitude: 'vineriaventidue',
  lilleandyspub: 'andyspubfrogner',
  wembleyfotballpub: 'wembleysportsbar',
};
export function matchCandidate(candidate: Candidate, venues: Existing[]) {
  return venues
    .map((venue) => ({
      venue,
      similarity: nameSimilarity(candidate.name, venue.name),
      metres: nearby(candidate, venue),
      sameStreet:
        street(candidate.address).length > 5 && street(candidate.address) === street(venue.address),
    }))
    .filter(
      (m) =>
        (m.similarity === 1 && (m.metres <= 500 || m.sameStreet)) ||
        (m.similarity >= 0.66 && (m.metres <= 110 || m.sameStreet)) ||
        (m.metres <= 35 &&
          (sameLocalName(candidate.name, m.venue.name) ||
            localAliases[normalized(candidate.name)] === normalized(m.venue.name))),
    )
    .sort((a, b) => b.similarity - a.similarity || a.metres - b.metres)[0];
}
export function importOsm(input: DiscoveryFile, dryRun = false) {
  const existing = db
    .prepare('SELECT id,name,address,latitude,longitude FROM venues')
    .all() as Existing[];
  const existingDiscoveries = new Map(
    (
      db.prepare('SELECT source_id,venue_id FROM venue_discoveries').all() as {
        source_id: string;
        venue_id: string;
      }[]
    ).map((r) => [r.source_id, r.venue_id]),
  );
  let added = 0,
    matched = 0,
    alreadyImported = 0,
    skipped = 0;
  const decisions: {
    osmId: string;
    name: string;
    venueId: string;
    matchedName?: string;
    reason: string;
    metres?: number;
  }[] = [];
  const at = new Date().toISOString();
  if (!dryRun) db.exec('BEGIN IMMEDIATE');
  try {
    for (const c of input.venues) {
      if (
        !c.osmId ||
        !c.name ||
        !Number.isFinite(c.latitude) ||
        !Number.isFinite(c.longitude) ||
        !/^https:\/\/www\.openstreetmap\.org\/(node|way|relation)\/\d+$/.test(c.source)
      )
        throw new Error('Invalid OpenStreetMap discovery candidate');
      if (/^https?:\/\//i.test(c.name)) {
        skipped++;
        decisions.push({ osmId: c.osmId, name: c.name, venueId: '', reason: 'invalid-venue-name' });
        continue;
      }
      const prior = existingDiscoveries.get(c.osmId);
      const match = prior ? undefined : matchCandidate(c, existing);
      const id = prior || match?.venue.id || 'osm-' + c.osmId.replace('/', '-');
      if (prior) alreadyImported++;
      else if (match) matched++;
      else {
        added++;
        const venue = {
          id,
          name: c.name,
          address: c.address || 'Oslo',
          latitude: c.latitude,
          longitude: c.longitude,
        };
        existing.push(venue);
        if (!dryRun)
          db.prepare(
            'INSERT INTO venues(id,name,address,latitude,longitude) VALUES(?,?,?,?,?)',
          ).run(id, c.name, venue.address, c.latitude, c.longitude);
      }
      // Discovery records never create prices or assert that an unvisited website has a menu.
      if (!dryRun)
        db.prepare(
          `INSERT INTO venue_discoveries(source_id,venue_id,discovery_url,website,menu_url,opening_hours,discovered_at,review_status,license) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(source_id) DO UPDATE SET discovery_url=excluded.discovery_url,website=excluded.website,menu_url=excluded.menu_url,opening_hours=excluded.opening_hours,review_status=excluded.review_status,license=excluded.license`,
        ).run(
          c.osmId,
          id,
          c.source,
          c.website,
          c.menuUrl,
          c.openingHours,
          at,
          db.prepare('SELECT 1 FROM menu_reviews WHERE venue_id=? LIMIT 1').get(id)
            ? 'reviewed'
            : 'pending',
          input.license,
        );
      existingDiscoveries.set(c.osmId, id);
      decisions.push({
        osmId: c.osmId,
        name: c.name,
        venueId: id,
        matchedName: match?.venue.name,
        reason: prior
          ? 'already-imported'
          : match
            ? match.sameStreet
              ? 'name-and-address'
              : 'name-and-coordinates'
            : 'new-unpriced-venue',
        metres: match && Number.isFinite(match.metres) ? Math.round(match.metres) : undefined,
      });
    }
    if (!dryRun) db.exec('COMMIT');
  } catch (e) {
    if (!dryRun) db.exec('ROLLBACK');
    throw e;
  }
  return { candidates: input.venues.length, added, matched, alreadyImported, skipped, decisions };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dryRun = process.argv.includes('--dry-run');
  const input = JSON.parse(readFileSync('data/osm-candidates.json', 'utf8')) as DiscoveryFile;
  const result = importOsm(input, dryRun);
  writeFileSync(
    'data/osm-import-report.json',
    JSON.stringify({ ...result, source: input.source, license: input.license, dryRun }, null, 2) +
      '\n',
  );
  if (!dryRun) writeCatalogueFiles(catalogue());
  console.log(
    JSON.stringify({
      candidates: result.candidates,
      added: result.added,
      matched: result.matched,
      alreadyImported: result.alreadyImported,
      skipped: result.skipped,
      dryRun,
    }),
  );
}
