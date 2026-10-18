import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cheapest, type Catalogue } from '../src/lib/domain';
const catalogue = JSON.parse(
  readFileSync(new URL('../src/data/catalogue.json', import.meta.url), 'utf8'),
) as Catalogue;
test('first party regular offers remain selectable, including explicitly undiscounted alcohol', () => {
  const venues = catalogue.venues.filter((v) => v.offers.some((o) => o.sourceKind === 'menu'));
  assert.ok(venues.length >= 12);
  const doner = venues.find((v) => v.name === 'Döner Bros Oslo S')!;
  assert.equal(cheapest(doner, new Date('2026-10-16T18:00Z'))?.price, 48);
  const kiellands = venues.find((v) => v.id === '759')!;
  const regular = cheapest(kiellands, new Date('2026-10-16T19:00Z'), true);
  assert.equal(regular?.sourceKind, 'menu');
  assert.equal(regular?.price, 59);
});
test('branch menu schedules replace obsolete guide prices without filling unsupported periods', () => {
  const aker = catalogue.venues.find((v) => v.id === '1083')!;
  assert.equal(cheapest(aker, new Date('2026-10-16T18:58:30Z'))?.price, 59);
  assert.equal(cheapest(aker, new Date('2026-10-16T18:59:30Z')), undefined);
  assert.equal(cheapest(aker, new Date('2026-10-16T19:00:00Z'))?.price, 89);
  assert.equal(cheapest(aker, new Date('2026-10-16T19:00:00Z'), true), undefined);
  const steen = catalogue.venues.find((v) => v.id === '912')!;
  assert.equal(cheapest(steen, new Date('2026-10-16T17:00:00Z')), undefined);
});
test('actual half-litre filter retains verified KosKos size alternative', () => {
  const venue = catalogue.venues.find((v) => v.name.startsWith('KosKos'))!;
  assert.equal(cheapest(venue, new Date(), true)?.ml, 600);
  assert.equal(cheapest(venue, new Date(), true, true)?.price, 129);
});
