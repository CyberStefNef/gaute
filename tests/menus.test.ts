import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
test('automatic menu sync cannot overwrite or downgrade a visual menu review', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'gaute-menu-test-'));
  process.env.PILS_DATA_DIR = dir;
  const { db, saveVenue, catalogue } = await import('../server/db');
  const { syncMenus } = await import('../server/menus');
  try {
    saveVenue({
      id: '1',
      name: 'Kulturhuset',
      address: 'Oslo',
      latitude: 59.9,
      longitude: 10.7,
      offers: [
        {
          id: 'own-menu-1',
          beer: 'Hansa',
          price: 102,
          ml: 500,
          checkedAt: '2026-10-16',
          condition: 'regular',
          source: 'https://example.org/visual',
          sourceKind: 'menu',
        },
      ],
    });
    db.prepare('UPDATE venues SET menu_url=?,menu_status=?,menu_checked_at=? WHERE id=?').run(
      'https://example.org/visual',
      'Visually checked on venue menu',
      '2026-10-16',
      '1',
    );
    db.prepare('INSERT INTO menu_reviews VALUES(?,?,?,?,?,?,?,?)').run(
      'r',
      '1',
      'https://example.org/visual',
      'menu-price-verified',
      '2026-10-16',
      'Visual review',
      'image.png',
      '[]',
    );
    await syncMenus(async () => '<p>No readable price</p>');
    await syncMenus(async () => '<p>Hansa 0,25/0,5L:61,-/199,-</p>');
    const venue = catalogue().venues[0];
    assert.equal(venue.offers[0].price, 102);
    assert.equal(venue.offers[0].id, 'own-menu-1');
    assert.equal(venue.menuStatus, 'Visually checked on venue menu');
    assert.equal(venue.menuCheckedAt, '2026-10-16');
    assert.equal(venue.menuUrl, 'https://example.org/visual');
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
