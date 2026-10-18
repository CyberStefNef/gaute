import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import retiredVenueIds from '../src/data/retired-venue-ids.json';
import { bundledCatalogue, withExpansion } from '../src/lib/catalogue';
import { writeCatalogueFiles } from '../server/catalogue-files';
import type { Catalogue } from '../src/lib/domain';

test('retired duplicate imports stay removed through cached API and research refreshes', () => {
  const template = bundledCatalogue.venues.find((venue) => venue.city === 'oslo')!;
  const retired = retiredVenueIds.map((id) => ({ ...template, id }));
  const fresh = { ...template, id: 'new-independent-oslo-venue', name: 'New independent venue' };
  const input: Catalogue = {
    fetchedAt: '2026-10-20T00:00:00Z',
    source: 'New research',
    venues: [...retired, fresh],
  };
  const refreshed = withExpansion(input);
  for (const id of retiredVenueIds)
    assert.equal(
      refreshed.venues.some((venue) => venue.id === id),
      false,
    );
  assert.ok(
    refreshed.venues.some((venue) => venue.id === fresh.id),
    'Future independently researched venues can still be added',
  );

  const directory = mkdtempSync(path.join(tmpdir(), 'gaute-cutover-'));
  try {
    writeFileSync(path.join(directory, 'oslo.json'), JSON.stringify({ ...input, venues: retired }));
    const assembled = writeCatalogueFiles(input, directory);
    const seed = JSON.parse(readFileSync(path.join(directory, 'oslo.json'), 'utf8')) as Catalogue;
    for (const id of retiredVenueIds) {
      assert.equal(
        seed.venues.some((venue) => venue.id === id),
        false,
        'Old research archive entries cannot restore retired imports',
      );
      assert.equal(
        assembled.venues.some((venue) => venue.id === id),
        false,
      );
    }
    assert.deepEqual(seed.venues, [fresh]);
    assert.equal(
      input.venues.length,
      retiredVenueIds.length + 1,
      'Research input remains untouched',
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
