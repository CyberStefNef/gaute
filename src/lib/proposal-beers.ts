import { offerBeerId } from './beers';
import type { BeerType, Venue } from './domain';
import { compareText } from './sort-text';

// Start with this bar's beers, while keeping the entire catalogue searchable.
export function proposalBeerOptions(types: BeerType[], venue: Venue): BeerType[] {
  const local = new Set(venue.offers.map(offerBeerId));
  return [...types].sort(
    (a, b) => Number(local.has(b.id)) - Number(local.has(a.id)) || compareText(a.name, b.name),
  );
}

export function resolveProposalBeer(
  types: BeerType[],
  input: { beerTypeId?: string },
): { beer: string; beerTypeId?: string } {
  if (input.beerTypeId) {
    const known = types.find((beer) => beer.id === input.beerTypeId);
    if (!known) throw Error('This beer is no longer available. Choose another beer or skip it.');
    return { beer: known.name, beerTypeId: known.id };
  }
  return { beer: '' };
}
