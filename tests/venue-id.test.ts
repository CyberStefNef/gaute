import test from 'node:test';
import assert from 'node:assert/strict';
import { canonicalVenueId, venueIndexWithRedirects } from '../src/lib/venue-id';
import { database } from './convex-fixture';
import { venueById } from '../convex/venueIdentity';
test('only explicit reviewed IDs redirect; names and removed venues never invent a replacement', async () => {
  const mapping = { retired: 'intermediate', intermediate: 'current' };
  assert.equal(canonicalVenueId('retired', mapping), 'current');
  assert.equal(canonicalVenueId('missing', mapping), 'missing');
  assert.throws(() => canonicalVenueId('a', { a: 'b', b: 'a' }), /review/);
  assert.throws(
    () =>
      venueIndexWithRedirects([{ id: 'current', name: 'Current name' }], { retired: 'missing' }),
    /current venue/,
  );
  const rows = venueIndexWithRedirects([{ id: 'current', name: 'Current name' }], mapping);
  const f = database();
  await f.t.run(async (ctx) => {
    for (const row of rows) await ctx.db.insert('venues', row);
  });
  assert.equal((await f.t.run((ctx) => venueById(ctx, 'retired')))!.key, 'current');
  assert.equal(await f.t.run((ctx) => venueById(ctx, 'removed')), null);
});
test('the venue index carries each venue’s city, and redirects inherit their target’s', () => {
  const rows = venueIndexWithRedirects(
    [
      { id: 'bergen-kvarteret', name: 'Kvarteret', city: 'bergen' },
      { id: 'legacy-oslo-bar', name: 'Old Oslo' },
    ],
    { 'bergen-old': 'bergen-kvarteret' },
  );
  assert.deepEqual(
    rows.map((row) => [row.key, row.city]),
    [
      ['bergen-kvarteret', 'bergen'],
      ['legacy-oslo-bar', 'oslo'],
      ['bergen-old', 'bergen'],
    ],
  );
});
