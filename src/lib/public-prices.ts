import type { Offer, PlannedBeer } from './domain';
import type { RoutePlan } from './routes';
import { publicPriceEstimate } from './price-estimates';

export function publicationDate(value: unknown): string | undefined {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value
    ? value
    : undefined;
}
/** Keep independently recorded menus and dated guide reports distinct. */
export function publicPriceSource(
  offer: Pick<
    Offer,
    'source' | 'sourceKind' | 'sourcePublishedAt' | 'sourceObservedAt' | 'priceEstimate'
  >,
) {
  if (offer.priceEstimate) return undefined;
  if (
    (offer.sourceKind !== 'menu' &&
      !(
        offer.sourceKind === 'guide' &&
        (publicationDate(offer.sourcePublishedAt) || publicationDate(offer.sourceObservedAt))
      )) ||
    !offer.source
  )
    return undefined;
  try {
    const url = new URL(offer.source);
    return /^https?:$/.test(url.protocol) &&
      url.hostname !== 'gaute.beer' &&
      !url.hostname.endsWith('.ts.net')
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}
export function publicOffer(offer: Offer): Offer {
  const priceEstimate = publicPriceEstimate(offer.priceEstimate, offer.price);
  const source = publicPriceSource(offer);
  return {
    id: offer.id,
    beer: offer.beer,
    ...(offer.beerTypeId ? { beerTypeId: offer.beerTypeId } : {}),
    ...(offer.menuBeer ? { menuBeer: offer.menuBeer } : {}),
    price: offer.price,
    ml: offer.ml,
    condition: offer.condition,
    checkedAt: offer.checkedAt,
    sourceKind: source ? offer.sourceKind : 'imported',
    ...(offer.currency ? { currency: offer.currency } : {}),
    ...(priceEstimate ? { priceEstimate } : {}),
    ...(source ? { source } : {}),
    ...(source && offer.sourceKind === 'guide' ? guideDates(offer) : {}),
  };
}
function guideDates(offer: Pick<Offer, 'sourcePublishedAt' | 'sourceObservedAt'>) {
  const published = publicationDate(offer.sourcePublishedAt),
    observed = publicationDate(offer.sourceObservedAt);
  return {
    ...(published ? { sourcePublishedAt: published } : {}),
    ...(observed ? { sourceObservedAt: observed } : {}),
  };
}
export function publicPlannedBeer<T extends PlannedBeer>(item: T): T {
  const {
    source: _,
    sourceKind: __,
    sourcePublishedAt: ___,
    sourceObservedAt: ____,
    priceEstimate: _____,
    ...rest
  } = item;
  const priceEstimate = publicPriceEstimate(item.priceEstimate, item.price);
  const source = publicPriceSource({
    source: item.source,
    sourceKind: item.sourceKind || 'imported',
    sourcePublishedAt: item.sourcePublishedAt,
    sourceObservedAt: item.sourceObservedAt,
    priceEstimate,
  });
  return {
    ...rest,
    sourceKind: source ? item.sourceKind : 'imported',
    ...(priceEstimate ? { priceEstimate } : {}),
    ...(source ? { source } : {}),
    ...(source && item.sourceKind === 'guide' ? guideDates(item) : {}),
  } as T;
}
/** Saved routes keep their observations; stale source metadata is never re-published. */
export function publicSavedPlan<T extends object>(value: T): T {
  const plan = value as unknown as RoutePlan;
  return {
    ...value,
    stops: plan.stops.map(({ venue, offer }) => ({
      venue: {
        id: venue.id,
        name: venue.name,
        address: venue.address,
        latitude: venue.latitude,
        longitude: venue.longitude,
        offers: [],
        ...(venue.city ? { city: venue.city } : {}),
      },
      offer: publicOffer(offer),
    })),
  };
}
