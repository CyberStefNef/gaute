import { readFileSync, writeFileSync } from 'node:fs';
import { db } from '../server/db';
import type { VerificationEntry, VerificationFile } from '../server/verification';

type Element = {
  id: number;
  lat: number;
  lon: number;
  timestamp?: string;
  tags?: Record<string, string>;
};
const input = process.argv[2] || 'evidence/verification-2026-10-16/live-osm.json';
const output = process.argv[3] || 'evidence/verification-2026-10-16/shard-osm.json';
const live = JSON.parse(readFileSync(input, 'utf8')) as { observedAt: string; elements: Element[] };
const prior = JSON.parse(readFileSync('data/osm-candidates.json', 'utf8')) as {
  venues: { osmId: string; name: string }[];
};
const byId = new Map(live.elements.map((e) => ['node/' + e.id, e]));
const oldNames = new Map(prior.venues.map((v) => [v.osmId, v.name]));
const normalize = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9øæ]/g, '');
const discoveries = db
  .prepare('SELECT d.*,v.name,v.address FROM venue_discoveries d JOIN venues v ON v.id=d.venue_id')
  .all() as {
  source_id: string;
  venue_id: string;
  discovery_url: string;
  name: string;
  address: string;
}[];
const entries = new Map<string, VerificationEntry>();
for (const row of discoveries) {
  const element = byId.get(row.source_id);
  if (!element) continue;
  const tags = element.tags || {},
    sameIdentity =
      !!tags.name && normalize(tags.name) === normalize(oldNames.get(row.source_id) || row.name);
  const notes =
    'Live OpenStreetMap tags; community listing, not venue confirmation.' +
    (element.timestamp ? ' Element last edited ' + element.timestamp + '.' : '');
  const entry = entries.get(row.venue_id) || {
    venueId: row.venue_id,
    name: row.name,
    checkedAt: live.observedAt,
    sources: [],
  };
  entry.sources.push({
    url: row.discovery_url,
    kind: 'osm',
    status: 'checked',
    notes: sameIdentity
      ? notes
      : 'Name changed or absent in current tags; prior listing retained for review. ' + notes,
  });
  if (sameIdentity) {
    if (tags.opening_hours)
      entry.openingHours = {
        text: tags.opening_hours,
        source: row.discovery_url,
        sourceKind: 'osm',
        checkedAt: live.observedAt,
        notes,
      };
    const corrections: NonNullable<VerificationEntry['corrections']> = {};
    if (
      row.address.toLowerCase().trim() === 'oslo' &&
      tags['addr:street'] &&
      tags['addr:housenumber']
    )
      corrections.address =
        tags['addr:street'] +
        ' ' +
        tags['addr:housenumber'] +
        (tags['addr:postcode'] ? ', ' + tags['addr:postcode'] + ' Oslo' : ', Oslo');
    const website = tags.website || tags['contact:website'];
    if (website && /^https?:\/\//i.test(website)) corrections.website = website;
    if (Object.keys(corrections).length) {
      entry.corrections = { ...entry.corrections, ...corrections };
      entry.correctionSource = row.discovery_url;
    }
  }
  entries.set(row.venue_id, entry);
}
const result: VerificationFile = {
  observedAt: live.observedAt,
  scope: [...entries.keys()],
  entries: [...entries.values()],
};
writeFileSync(output, JSON.stringify(result, null, 2) + '\n');
console.log({
  liveElements: live.elements.length,
  matchedVenues: entries.size,
  hours: result.entries.filter((e) => e.openingHours).length,
  corrections: result.entries.filter((e) => e.corrections).length,
});
