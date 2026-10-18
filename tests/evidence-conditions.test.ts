import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { cheapest, eligible } from '../src/lib/domain';

test('visual evidence import preserves timed and unknown conditions without making them regular prices', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'gaute-evidence-condition-'));
  process.env.PILS_DATA_DIR = path.join(dir, 'data');
  const { db, saveVenue } = await import('../server/db');
  try {
    for (const id of ['timed', 'legacyTimed', 'regular', 'unknown'])
      saveVenue({ id, name: id, address: 'Oslo', latitude: 59.9, longitude: 10.7, offers: [] });
    mkdirSync(path.join(dir, 'src/data'), { recursive: true });
    const at = '2026-10-16T18:00:00.000Z';
    const entry = (venueId: string, beers: Record<string, unknown>[]) => ({
      venueId,
      name: venueId,
      address: 'Oslo',
      officialUrl: 'https://example.org/menu',
      observedAt: at,
      status: 'menu-price-verified',
      beers,
    });
    const audit = path.join(dir, 'reviewed.json');
    writeFileSync(
      audit,
      JSON.stringify({
        observedAt: at,
        venues: [
          entry('timed', [
            {
              name: 'Hansa',
              price: 59,
              ml: 400,
              condition: 'Frem til kl. 21:00',
              serviceMode: 'on-premises',
            },
            {
              name: 'Hansa',
              price: 89,
              ml: 400,
              condition: 'Fra kl. 21:00',
              serviceMode: 'on-premises',
            },
          ]),
          entry('legacyTimed', [
            {
              name: 'Hansa',
              price: 59,
              ml: 400,
              conditions: 'Frem til kl. 21:00',
              serviceMode: 'on-premises',
            },
          ]),
          entry('regular', [
            {
              name: 'Pils',
              price: 100,
              ml: 500,
              conditions: 'No special time restriction displayed',
              serviceMode: 'on-premises',
            },
          ]),
          entry('unknown', [
            {
              name: 'Pils',
              price: 50,
              ml: 400,
              condition: 'Vilkår ikke bekreftet',
              serviceMode: 'on-premises',
            },
          ]),
        ],
      }),
    );
    const run = spawnSync(
      process.execPath,
      [
        '--import',
        path.resolve('node_modules/tsx/dist/loader.mjs'),
        path.resolve('scripts/import-evidence.ts'),
        audit,
      ],
      {
        cwd: dir,
        env: { ...process.env, PILS_DATA_DIR: path.join(dir, 'data') },
        encoding: 'utf8',
      },
    );
    assert.equal(run.status, 0, run.stderr || run.stdout);
    const result = JSON.parse(readFileSync(path.join(dir, 'src/data/catalogue.json'), 'utf8'));
    const timed = result.venues.find((v: { id: string }) => v.id === 'timed');
    assert.deepEqual(
      timed.offers.map((o: { condition: string }) => o.condition),
      ['Frem til kl. 21:00', 'Fra kl. 21:00'],
    );
    assert.equal(cheapest(timed, new Date('2026-10-16T18:59:00Z'))?.price, 59);
    assert.equal(cheapest(timed, new Date('2026-10-16T19:00:00Z'))?.price, 89);
    assert.equal(cheapest(timed, new Date('2026-10-16T19:00:00Z'), true), undefined);
    const legacy = result.venues.find((v: { id: string }) => v.id === 'legacyTimed');
    assert.equal(cheapest(legacy, new Date('2026-10-16T18:59:00Z'))?.price, 59);
    assert.equal(cheapest(legacy, new Date('2026-10-16T19:00:00Z')), undefined);
    const regular = result.venues.find((v: { id: string }) => v.id === 'regular');
    assert.ok(eligible(regular.offers[0], new Date('2026-10-16T19:00:00Z'), true));
    const unknown = result.venues.find((v: { id: string }) => v.id === 'unknown');
    assert.equal(cheapest(unknown, new Date('2026-10-16T19:00:00Z')), undefined);
    assert.equal(timed.offers[0].checkedAt, at);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
