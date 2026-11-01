import type { Catalogue, PlannedBeer } from './domain';
import { isCanonicalCityId, isCurrency } from './cities';
import { validBeerCounts } from './tonight';
import { validPriceEstimate } from './price-estimates';
import { validUndatedPrice, validVolumeEstimate } from './serving-evidence';

function validBeer(value: unknown): value is PlannedBeer {
  if (!value || typeof value !== 'object') return false;
  const beer = value as PlannedBeer;
  return (
    ['id', 'venueId', 'venue', 'beer', 'note', 'condition', 'addedAt'].every(
      (key) => typeof beer[key as keyof PlannedBeer] === 'string',
    ) &&
    (beer.city === undefined || isCanonicalCityId(beer.city)) &&
    (beer.currency === undefined || isCurrency(beer.currency)) &&
    typeof beer.done === 'boolean' &&
    Number.isFinite(beer.price) &&
    (beer.price > 0 || (beer.kind === 'bar' && beer.price === 0)) &&
    validPriceEstimate(beer.priceEstimate, beer.price) &&
    validVolumeEstimate(beer.volumeEstimate) &&
    validUndatedPrice(beer) &&
    Number.isFinite(beer.ml) &&
    (beer.ml > 0 || (beer.kind === 'bar' && beer.ml === 0)) &&
    validBeerCounts(beer.beerCounts)
  );
}
export function validSavedPlan(value: unknown): value is PlannedBeer[] {
  return Array.isArray(value) && value.every(validBeer);
}

export async function restoreState(
  read: <T>(key: string) => Promise<T | null>,
  includeCatalogue = true,
) {
  const [catalogue, plan] = await Promise.allSettled([
    includeCatalogue ? read<Catalogue>('catalogue') : Promise.resolve(null),
    read<PlannedBeer[]>('plan'),
  ]);
  const planReadable =
    plan.status === 'fulfilled' && (plan.value === null || validSavedPlan(plan.value));
  return {
    catalogue: catalogue.status === 'fulfilled' ? catalogue.value : null,
    plan: planReadable && plan.status === 'fulfilled' ? plan.value : null,
    planReadable,
  };
}
