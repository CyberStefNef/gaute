import { test } from 'node:test';
import assert from 'node:assert/strict';
import { proposalBeerOptions, resolveProposalBeer } from '../src/lib/proposal-beers';
import { matchesBeerQuery } from '../src/lib/beers';
import type { BeerType, Venue } from '../src/lib/domain';

const types: BeerType[] = [
  { id: 'a', name: 'Alpha', aliases: ['Álpha Pilsner'] },
  { id: 'b', name: 'Beta', aliases: [] },
  { id: 'c', name: 'Charlie', aliases: [] },
];
const venue: Venue = {
  id: 'bar',
  name: 'Bar',
  address: '',
  latitude: null,
  longitude: null,
  offers: [
    {
      id: 'offer',
      beer: 'Charlie',
      beerTypeId: 'c',
      price: 100,
      ml: 500,
      checkedAt: '2026-10-29',
      sourceKind: 'menu',
      condition: '',
    },
  ],
};

test('proposal picker prioritizes venue beers and retains every canonical option and alias', () => {
  const options = proposalBeerOptions(types, venue);
  assert.deepEqual(
    options.map((beer) => beer.id),
    ['c', 'a', 'b'],
  );
  assert.deepEqual(
    options.filter((beer) => matchesBeerQuery(beer, 'alpha pilsner')).map((beer) => beer.id),
    ['a'],
  );
  assert.deepEqual(
    types.map((beer) => beer.id),
    ['a', 'b', 'c'],
  );
});

test('canonical proposal IDs resolve to server labels and reject stale or invented IDs', () => {
  assert.deepEqual(resolveProposalBeer(types, { beerTypeId: 'a' }), {
    beerTypeId: 'a',
    beer: 'Alpha',
  });
  assert.throws(
    () => resolveProposalBeer(types, { beerTypeId: 'missing' }),
    /Choose another beer or skip/,
  );
});

test('beer selection remains optional', () => {
  assert.deepEqual(resolveProposalBeer(types, {}), { beer: '' });
});
