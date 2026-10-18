import { registerBeer } from '../server/beer-types';
import { readFileSync, existsSync, mkdirSync, copyFileSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { db, catalogue } from '../server/db';
import { writeCatalogueFiles } from '../server/catalogue-files';
db.exec(
  `CREATE TABLE IF NOT EXISTS menu_reviews(id TEXT PRIMARY KEY,venue_id TEXT NOT NULL REFERENCES venues(id),official_url TEXT NOT NULL,status TEXT NOT NULL,observed_at TEXT NOT NULL,notes TEXT NOT NULL,evidence_path TEXT,observations TEXT NOT NULL);`,
);
const mapping: Record<string, string> = {
  Kulturhuset: '550',
  Underbar: '425',
  Postkontoret: '494',
  'Beer Palace': '12',
  'Per på Hjørnet': '460',
  'Café Fiasco': '443',
  'Café Sara': '379',
  'London Pub': '473',
  'Mad Goat Tap Room': '532',
  Smelteverket: '1677',
  'Oslo Mekaniske Verksted': '517',
  'Bohemen Sportspub': '551',
  'Restaurant Schrøder': '486',
};
async function main() {
  let count = 0;
  mkdirSync('evidence/archive', { recursive: true });
  const files = process.argv.slice(2);
  for (const file of files.length
    ? files
    : ['evidence/cheap-menu-audit.json', 'evidence/central-menu-audit.json']) {
    if (!existsSync(file)) continue;
    const data = JSON.parse(readFileSync(file, 'utf8'));
    for (const entry of [...(data.venues || data.entries || []), ...(data.newVenues || [])]) {
      const name = entry.name || entry.venue,
        url = entry.officialUrl || entry.officialURL || '',
        at = entry.observedAt || data.observedAt;
      let id = entry.venueId || mapping[name];
      if (!id) {
        const rows = db.prepare('SELECT id,name,address FROM venues').all() as {
          id: string;
          name: string;
          address: string;
        }[];
        const normalized = (s: string) =>
          s
            .toLowerCase()
            .normalize('NFKD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/[^a-z0-9]/g, '');
        const exact = rows.find((r) => normalized(r.name) === normalized(name));
        const byStreet = rows.filter(
          (r) =>
            r.address.split(',')[0].toLowerCase() === entry.address.split(',')[0].toLowerCase(),
        );
        id = exact?.id || (byStreet.length === 1 ? byStreet[0].id : undefined);
      }
      if (!id) {
        id =
          'own-' +
          createHash('sha256')
            .update(name + '|' + entry.address)
            .digest('hex')
            .slice(0, 14);
        let lat = entry.latitude ?? null,
          lon = entry.longitude ?? null;
        try {
          const r = await fetch(
            'https://ws.geonorge.no/adresser/v1/sok?' +
              new URLSearchParams({
                sok: entry.address.split(',')[0] + ' Oslo',
                treffPerSide: '1',
              }),
            { signal: AbortSignal.timeout(10000) },
          );
          const d = await r.json();
          const address = d.adresser?.[0];
          if (address?.kommunenavn === 'OSLO') {
            lat = address.representasjonspunkt.lat;
            lon = address.representasjonspunkt.lon;
          }
        } catch {}
        db.prepare(
          'INSERT OR IGNORE INTO venues(id,name,address,latitude,longitude) VALUES(?,?,?,?,?)',
        ).run(id, name, entry.address, lat, lon);
      }
      if (entry.address && entry.address.trim().toLowerCase() !== 'oslo')
        db.prepare("UPDATE venues SET address=? WHERE id=? AND lower(trim(address))='oslo'").run(
          entry.address,
          id,
        );
      let image: string | null = null;
      const evidence = entry.evidenceFile || entry.screenshotPath || entry.screenshotpath;
      if (evidence && existsSync(evidence)) {
        const hash = createHash('sha256').update(readFileSync(evidence)).digest('hex');
        image = 'archive/' + hash + path.extname(evidence);
        if (!existsSync('evidence/' + image)) copyFileSync(evidence, 'evidence/' + image);
      }
      const reviewId = createHash('sha256')
        .update(id + '|' + url + '|' + at)
        .digest('hex')
        .slice(0, 24);
      db.prepare(
        'INSERT OR REPLACE INTO menu_reviews(id,venue_id,official_url,status,observed_at,notes,evidence_path,observations) VALUES(?,?,?,?,?,?,?,?)',
      ).run(
        reviewId,
        id,
        url,
        entry.status,
        at,
        entry.notes || '',
        image,
        JSON.stringify(entry.beers || []),
      );
      db.prepare("UPDATE venue_discoveries SET review_status='reviewed' WHERE venue_id=?").run(id);
      db.prepare('UPDATE venues SET menu_url=?,menu_status=?,menu_checked_at=? WHERE id=?').run(
        url,
        entry.status === 'menu-price-verified'
          ? 'Visually checked on venue menu'
          : entry.notes || entry.status,
        at,
        id,
      );
      if (entry.status === 'menu-price-verified') {
        const beers = (entry.beers || []).filter(
          (b: any) =>
            b.price > 0 && b.ml > 0 && b.available !== false && b.serviceMode !== 'takeaway',
        );
        if (!beers.length) continue;
        db.exec('BEGIN IMMEDIATE');
        try {
          db.prepare("DELETE FROM offers WHERE venue_id=? AND source_kind='menu'").run(id);
          for (const [i, b] of beers.entries()) {
            // Reviewed timed/restricted offers supply their exact eligibility text.
            // A regular-price prefix would make the eligibility parser ignore those limits.
            const restrictions =
              /\bstudent|\bmember|\bmedlem|happy.?hour|\bbefore\b|\bafter\b|(?:frem til|fram til|før|fra|etter|til)\s*(?:kl\.?\s*)?\d/i.test(
                b.conditions || '',
              );
            const condition =
              b.condition === undefined
                ? restrictions
                  ? b.conditions
                  : 'Regular menu price · ' +
                    (b.conditions || 'No special time restriction displayed')
                : b.condition;
            if (typeof condition !== 'string' || !condition.trim())
              throw new Error('Invalid reviewed offer condition: ' + id);
            db.prepare(
              'INSERT OR REPLACE INTO offers(id,venue_id,beer,price,ml,checked_at,condition,source,source_kind,beer_type_id) VALUES(?,?,?,?,?,?,?,?,?,?)',
            ).run(
              'own-menu-' + id + '-' + i,
              id,
              b.name,
              b.price,
              b.ml,
              at,
              condition.trim(),
              url,
              'menu',
              registerBeer(db, b.name),
            );
          }
          db.exec('COMMIT');
          count++;
        } catch (e) {
          db.exec('ROLLBACK');
          throw e;
        }
      }
    }
  }
  writeCatalogueFiles(catalogue());
  console.log('Visual menu evidence imported for', count, 'venues');
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
