import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
test('SQLite import is atomic and idempotent; bad refresh preserves prior prices', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'gaute-db-test-'));
  process.env.PILS_DATA_DIR = dir;
  const { db, saveVenue, catalogue } = await import('../server/db');
  const venue = {
    id: '1',
    name: "Bar O'Connor",
    address: 'Oslo',
    latitude: 59.9,
    longitude: 10.7,
    offers: [
      {
        id: 'guide-1',
        beer: 'Pils',
        price: 59,
        ml: 500,
        checkedAt: '2026-10-16',
        condition: 'regular',
        source: 'https://example.org',
        sourceKind: 'guide' as const,
      },
    ],
  };
  try {
    saveVenue(venue);
    saveVenue(venue);
    assert.equal(catalogue().venues.length, 1);
    assert.equal(catalogue().venues[0].offers.length, 1);
    assert.throws(() => saveVenue({ ...venue, offers: [{ ...venue.offers[0], price: -1 }] }));
    assert.equal(catalogue().venues[0].offers[0].price, 59);
    assert.equal(db.prepare('PRAGMA integrity_check').get()?.integrity_check, 'ok');
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
