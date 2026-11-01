import type { Offer, PlannedBeer } from './domain';
import type { RoutePlan, RoutePlace, WalkingRoute } from './routes';
import type { SharedItem } from './shared-protocol';
import { publicPriceEstimate } from './price-estimates';
import { validVenueAccess } from './venue-access';
import { validBeerCounts } from './tonight';
import { EVIDENCE_LIMITS, publicVolumeEstimate, validUndatedPrice } from './serving-evidence';

export function publicationDate(value: unknown): string | undefined {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/.test(value)
  )
    return undefined;
  const day = value.slice(0, 10);
  return Number.isFinite(Date.parse(value)) && new Date(day).toISOString().slice(0, 10) === day
    ? day
    : undefined;
}
/** Keep independently recorded menus and dated guide reports distinct. */
export function publicPriceSource(
  offer: Pick<
    Offer,
    | 'source'
    | 'sourceKind'
    | 'sourcePublishedAt'
    | 'sourceObservedAt'
    | 'sourceDateUnknown'
    | 'priceEstimate'
  >,
) {
  if (offer.priceEstimate) return undefined;
  if (
    (offer.sourceKind !== 'menu' &&
      !(
        offer.sourceKind === 'guide' &&
        (publicationDate(offer.sourcePublishedAt) ||
          publicationDate(offer.sourceObservedAt) ||
          offer.sourceDateUnknown === true)
      )) ||
    !offer.source ||
    offer.source.length > EVIDENCE_LIMITS.source
  )
    return undefined;
  try {
    const url = new URL(offer.source);
    return /^https?:$/.test(url.protocol) &&
      url.href.length <= EVIDENCE_LIMITS.source &&
      !url.username &&
      !url.password &&
      url.hostname !== 'gaute.beer' &&
      !url.hostname.endsWith('.ts.net')
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}
/** A retrieval timestamp must never masquerade as the age of a guide report. */
export function guideReference(offer: Parameters<typeof publicPriceSource>[0]) {
  const source = publicPriceSource(offer);
  if (offer.sourceKind !== 'guide' || !source) return undefined;
  const observed = publicationDate(offer.sourceObservedAt);
  return {
    source,
    date: observed || publicationDate(offer.sourcePublishedAt),
    observed: !!observed,
  };
}
export function publicOffer(offer: Offer): Offer {
  if (!validUndatedPrice(offer)) throw new Error('Invalid undated price evidence');
  const priceEstimate = publicPriceEstimate(offer.priceEstimate, offer.price);
  const volumeEstimate = publicVolumeEstimate(offer.volumeEstimate);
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
    ...(volumeEstimate ? { volumeEstimate } : {}),
    ...(source ? { source } : {}),
    ...(source && offer.sourceDateUnknown ? { sourceDateUnknown: true as const } : {}),
    ...(source && offer.sourceKind === 'guide' ? guideDates(offer) : {}),
  };
}
function guideDates(
  offer: Pick<Offer, 'sourcePublishedAt' | 'sourceObservedAt' | 'sourceDateUnknown'>,
) {
  const published = publicationDate(offer.sourcePublishedAt),
    observed = publicationDate(offer.sourceObservedAt);
  return {
    ...(published ? { sourcePublishedAt: published } : {}),
    ...(observed ? { sourceObservedAt: observed } : {}),
    ...(offer.sourceDateUnknown ? { sourceDateUnknown: true as const } : {}),
  };
}
export function publicPlannedBeer(item: SharedItem): SharedItem;
export function publicPlannedBeer(item: PlannedBeer): PlannedBeer;
export function publicPlannedBeer(
  item: PlannedBeer & Partial<SharedItem>,
): PlannedBeer & Partial<SharedItem> {
  if (!validUndatedPrice(item)) throw new Error('Invalid undated price evidence');
  if (!validBeerCounts(item.beerCounts)) throw new Error('Invalid beer counts');
  const priceEstimate = publicPriceEstimate(item.priceEstimate, item.price);
  const volumeEstimate = publicVolumeEstimate(item.volumeEstimate);
  const source = publicPriceSource({
    source: item.source,
    sourceKind: item.sourceKind || 'imported',
    sourcePublishedAt: item.sourcePublishedAt,
    sourceObservedAt: item.sourceObservedAt,
    sourceDateUnknown: item.sourceDateUnknown,
    priceEstimate,
  });
  return {
    id: item.id,
    venueId: item.venueId,
    venue: item.venue,
    beer: item.beer,
    price: item.price,
    ml: item.ml,
    done: item.done,
    note: item.note,
    condition: item.condition,
    addedAt: item.addedAt,
    ...(item.kind ? { kind: item.kind } : {}),
    ...(item.city ? { city: item.city } : {}),
    ...(item.currency ? { currency: item.currency } : {}),
    ...(item.beerCounts ? { beerCounts: { ...item.beerCounts } } : {}),
    ...(item.rank !== undefined ? { rank: item.rank } : {}),
    ...(item.deleted !== undefined ? { deleted: item.deleted } : {}),
    ...(item.createdByMemberId ? { createdByMemberId: item.createdByMemberId } : {}),
    ...(item.noteByMemberId ? { noteByMemberId: item.noteByMemberId } : {}),
    sourceKind: source ? item.sourceKind : 'imported',
    ...(priceEstimate ? { priceEstimate } : {}),
    ...(volumeEstimate ? { volumeEstimate } : {}),
    ...(source ? { source } : {}),
    ...(source && item.sourceDateUnknown ? { sourceDateUnknown: true as const } : {}),
    ...(source && item.sourceKind === 'guide' ? guideDates(item) : {}),
  };
}
/** Saved routes keep their observations; stale source metadata is never re-published. */
export function publicSavedPlan(plan: RoutePlan): RoutePlan {
  return {
    start: publicRoutePlace(plan.start),
    end: publicRoutePlace(plan.end),
    walk: publicWalk(plan.walk),
    direct: publicWalk(plan.direct),
    considered: plan.considered,
    requestedStops: plan.requestedStops,
    maxExtraSeconds: plan.maxExtraSeconds,
    ...(plan.minSpacingMeters !== undefined ? { minSpacingMeters: plan.minSpacingMeters } : {}),
    ...(plan.mode ? { mode: plan.mode } : {}),
    ...(plan.excludedVenueIds ? { excludedVenueIds: [...plan.excludedVenueIds] } : {}),
    ...(plan.exactHalf !== undefined ? { exactHalf: plan.exactHalf } : {}),
    stops: plan.stops.map(({ venue, offer }) => ({
      venue: {
        id: venue.id,
        name: venue.name,
        address: venue.address,
        latitude: venue.latitude,
        longitude: venue.longitude,
        offers: [],
        ...(venue.city ? { city: venue.city } : {}),
        ...(venue.access && validVenueAccess(venue.access)
          ? {
              access: {
                type: venue.access.type,
                source: venue.access.source,
                checkedAt: venue.access.checkedAt,
                notes: venue.access.notes,
              },
            }
          : {}),
      },
      offer: publicOffer(offer),
    })),
  };
}

function publicRoutePlace(place: RoutePlace): RoutePlace {
  return {
    id: place.id,
    name: place.name,
    latitude: place.latitude,
    longitude: place.longitude,
    ...(place.city ? { city: place.city } : {}),
    ...(place.detail !== undefined ? { detail: place.detail } : {}),
  };
}

function publicWalk(walk: WalkingRoute): WalkingRoute {
  return {
    distance: walk.distance,
    duration: walk.duration,
    coordinates: walk.coordinates.map(([longitude, latitude]) => [longitude, latitude]),
  };
}
