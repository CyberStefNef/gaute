import type { UnsizedPrice, Venue, VolumeEstimate } from './domain';

export const EVIDENCE_LIMITS = {
  basis: 2000,
  sources: 10,
  source: 2000,
  alternatives: 20,
} as const;

/** Preserve a literal undated report without turning its retrieval into a visit date. */
export function validUndatedPrice(offer: {
  sourceDateUnknown?: unknown;
  sourceKind?: unknown;
  sourcePublishedAt?: unknown;
  sourceObservedAt?: unknown;
  condition?: unknown;
  priceEstimate?: unknown;
}): boolean {
  return (
    offer.sourceDateUnknown === undefined ||
    (offer.sourceDateUnknown === true &&
      (offer.sourceKind === 'guide' || offer.sourceKind === 'menu') &&
      offer.sourcePublishedAt === undefined &&
      offer.sourceObservedAt === undefined &&
      offer.priceEstimate === undefined &&
      typeof offer.condition === 'string' &&
      /undated|source date unknown|historical/i.test(offer.condition) &&
      !/regular/i.test(offer.condition))
  );
}

function publicSource(value: unknown): boolean {
  if (typeof value !== 'string' || value.length > EVIDENCE_LIMITS.source) return false;
  try {
    const url = new URL(value);
    return (
      /^https?:$/.test(url.protocol) &&
      url.href.length <= EVIDENCE_LIMITS.source &&
      !url.username &&
      !url.password &&
      url.hostname !== 'gaute.beer' &&
      !url.hostname.endsWith('.ts.net')
    );
  } catch {
    return false;
  }
}

export function validVolumeEstimate(value: unknown): value is VolumeEstimate | undefined {
  if (value === undefined) return true;
  if (!value || typeof value !== 'object') return false;
  const estimate = value as VolumeEstimate;
  return (
    typeof estimate.basis === 'string' &&
    estimate.basis.length <= EVIDENCE_LIMITS.basis &&
    !!estimate.basis.trim() &&
    ['low', 'medium'].includes(estimate.confidence) &&
    Array.isArray(estimate.sources) &&
    estimate.sources.length > 0 &&
    estimate.sources.length <= EVIDENCE_LIMITS.sources &&
    estimate.sources.every(publicSource) &&
    Array.isArray(estimate.alternativesMl) &&
    estimate.alternativesMl.length <= EVIDENCE_LIMITS.alternatives &&
    estimate.alternativesMl.every((ml) => Number.isFinite(ml) && ml > 0 && ml <= 10000)
  );
}

export function publicVolumeEstimate(value: unknown): VolumeEstimate | undefined {
  if (!validVolumeEstimate(value)) throw new Error('Invalid serving estimate');
  return value
    ? {
        basis: value.basis.trim(),
        confidence: value.confidence,
        sources: [...new Set(value.sources)],
        alternativesMl: [...new Set(value.alternativesMl)],
      }
    : undefined;
}

export function validUnsizedPrices(value: unknown): value is UnsizedPrice[] | undefined {
  return (
    value === undefined ||
    (Array.isArray(value) &&
      value.every(
        (price) =>
          price &&
          typeof price.id === 'string' &&
          !!price.id &&
          typeof price.beer === 'string' &&
          !!price.beer &&
          Number.isFinite(price.price) &&
          price.price > 0 &&
          typeof price.checkedAt === 'string' &&
          Number.isFinite(Date.parse(price.checkedAt)) &&
          typeof price.condition === 'string' &&
          ['menu', 'guide', 'imported'].includes(price.sourceKind) &&
          validUndatedPrice(price) &&
          publicSource(price.source) &&
          price.ml === undefined &&
          price.priceEstimate === undefined &&
          price.volumeEstimate === undefined,
      ))
  );
}

/** Retain menu order: amounts without sizes must not be ranked as comparable. */
export function unsizedPricesForDisplay(venue: Venue): UnsizedPrice[] {
  if (venue.availability && venue.availability.status !== 'open') return [];
  const prices = (venue.unsizedPrices || []).filter(
    (price) =>
      !venue.offers.some(
        (offer) =>
          offer.beer === price.beer &&
          offer.price === price.price &&
          offer.source === price.source &&
          offer.sourceKind === price.sourceKind,
      ),
  );
  const menu = prices.filter((price) => price.sourceKind === 'menu');
  return menu.length ? menu : prices;
}
