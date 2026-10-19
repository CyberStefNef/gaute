import { test } from 'node:test';
import assert from 'node:assert/strict';
import retiredVenueIds from '../src/data/retired-venue-ids.json';
import { bundledCatalogue, withExpansion } from '../src/lib/catalogue';
import type { Catalogue } from '../src/lib/domain';

test('retired duplicate imports stay removed through cached API refreshes', () => {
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

  assert.equal(input.venues.length, retiredVenueIds.length + 1, 'Input remains untouched');
});
