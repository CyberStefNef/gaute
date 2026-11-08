import { canonicalBeerSteps } from '../../src/lib/beers';
import { finishSteps } from '../../src/lib/cooperative-work';
import type { Catalogue } from '../../src/lib/domain';

export function canonicalBeerCatalogue(catalogue: Catalogue): Catalogue {
  return finishSteps(canonicalBeerSteps(catalogue));
}
