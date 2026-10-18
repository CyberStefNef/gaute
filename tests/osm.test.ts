import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
test('OSM discovery deduplicates nearby aliases, stays unpriced, preserves evidence and is idempotent', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'gaute-osm-test-'));
  process.env.PILS_DATA_DIR = dir;
  const { db, saveVenue, catalogue } = await import('../server/db');
  const { importOsm, matchCandidate } = await import('../scripts/import-osm');
  try {
    saveVenue({
      id: '1',
      name: 'Postkontoret på Tøyen Torg',
      address: 'Hagegata 27, Oslo',
      latitude: 59.915,
      longitude: 10.77,
      offers: [
        {
          id: 'menu-1',
          beer: 'Frydenlund',
          price: 118,
          ml: 500,
          checkedAt: '2026-10-16',
          condition: 'regular',
          source: 'https://example.org/menu',
          sourceKind: 'menu',
        },
      ],
    });
    db.prepare('INSERT INTO menu_reviews VALUES(?,?,?,?,?,?,?,?)').run(
      'review-1',
      '1',
      'https://example.org/menu',
      'menu-price-verified',
      '2026-10-16',
      'Visual review',
      'image.png',
      '[]',
    );
    const base = {
      osmId: 'node/1',
      name: 'Postkontoret',
      latitude: 59.91501,
      longitude: 10.77,
      address: 'Oslo',
      website: 'https://example.org',
      menuUrl: null,
      openingHours: null,
      source: 'https://www.openstreetmap.org/node/1',
    };
    const input = {
      source: 'https://download.geofabrik.de',
      license: 'ODbL',
      venues: [
        base,
        {
          ...base,
          osmId: 'node/2',
          source: 'https://www.openstreetmap.org/node/2',
          name: 'New bar',
          latitude: 59.92,
        },
        {
          ...base,
          osmId: 'node/3',
          source: 'https://www.openstreetmap.org/node/3',
          name: 'https://bad-name.example',
        },
      ],
    };
    const imported = importOsm(input);
    assert.equal(imported.added, 1);
    assert.equal(imported.matched, 1);
    assert.equal(imported.skipped, 1);
    assert.equal(importOsm(input).added, 0);
    assert.equal(importOsm(input).alreadyImported, 2);
    const result = catalogue();
    assert.equal(result.venues.length, 2);
    assert.equal(result.venues.find((v) => v.id === '1')?.offers[0].price, 118);
    assert.equal(result.venues.find((v) => v.id === '1')?.discoveryReviewStatus, 'reviewed');
    assert.equal(result.venues.find((v) => v.id !== '1')?.offers.length, 0);
    assert.equal(result.venues.find((v) => v.id !== '1')?.discoveryReviewStatus, 'pending');
    assert.equal(
      matchCandidate({ ...base, name: 'Same Chain', latitude: 59.95 }, [
        { id: 'different', name: 'Same Chain', address: 'Oslo', latitude: 59.91, longitude: 10.77 },
      ]),
      undefined,
    );
    assert.equal(db.prepare('SELECT count(*) n FROM menu_reviews').get()?.n, 1);
    // Clearly wrong-city rows remain in SQLite but are excluded from the Oslo catalogue.
    saveVenue({
      id: 'far',
      name: 'Kristiansand',
      address: 'Kristiansand',
      latitude: 58.145,
      longitude: 7.99,
      offers: [],
    });
    assert.equal(catalogue().venues.length, 2);
    assert.equal(db.prepare('SELECT count(*) n FROM venues').get()?.n, 3);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
