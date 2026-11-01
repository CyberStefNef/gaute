import type { Offer, PriceEstimate } from './domain';
import { EVIDENCE_LIMITS } from './serving-evidence';

/** A range describes the actual serving purchase, in the offer's currency. */
export function validPriceEstimate(
  value: unknown,
  amount: number,
): value is PriceEstimate | undefined {
  if (value === undefined) return true;
  if (!value || typeof value !== 'object') return false;
  const estimate = value as PriceEstimate;
  return (
    Number.isFinite(estimate.low) &&
    estimate.low > 0 &&
    Number.isFinite(estimate.high) &&
    estimate.high >= estimate.low &&
    amount >= estimate.low &&
    amount <= estimate.high &&
    typeof estimate.basis === 'string' &&
    estimate.basis.length <= EVIDENCE_LIMITS.basis &&
    !!estimate.basis.trim() &&
    (estimate.confidence === 'low' || estimate.confidence === 'medium') &&
    Array.isArray(estimate.sources) &&
    estimate.sources.length > 0 &&
    estimate.sources.length <= EVIDENCE_LIMITS.sources &&
    estimate.sources.every((source) => {
      if (typeof source !== 'string' || source.length > EVIDENCE_LIMITS.source) return false;
      try {
        const url = new URL(source);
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
    })
  );
}

export function publicPriceEstimate(value: unknown, amount: number): PriceEstimate | undefined {
  if (!validPriceEstimate(value, amount)) throw new Error('Invalid price estimate');
  if (!value) return undefined;
  return {
    low: value.low,
    high: value.high,
    basis: value.basis.trim(),
    confidence: value.confidence,
    sources: [...new Set(value.sources.map((source) => new URL(source).href))],
  };
}

export const isEstimatedPrice = (offer: Pick<Offer, 'priceEstimate'>) => !!offer.priceEstimate;

/** Apply after currency/number formatting, including normalized half-litres. */
export function priceLabel(
  offer: Pick<Offer, 'priceEstimate'>,
  formatted: string,
  comparisonEligible = true,
): string {
  return (isEstimatedPrice(offer) ? '≈ ' : '') + formatted + (comparisonEligible ? '' : ' *');
}

export function priceAccessibilityLabel(
  offer: Pick<Offer, 'priceEstimate' | 'volumeEstimate'>,
  formatted: string,
  estimatedLabel = 'Estimated price',
  servingLabel = 'Estimated serving size',
): string {
  return isEstimatedPrice(offer)
    ? estimatedLabel + ', ' + formatted
    : offer.volumeEstimate
      ? servingLabel + ', ' + formatted
      : formatted;
}

/** Only the normalized comparison is approximate when the actual amount is observed. */
export function comparisonPriceLabel(
  offer: Pick<Offer, 'priceEstimate' | 'volumeEstimate'>,
  formatted: string,
  comparisonEligible = true,
): string {
  return (
    (offer.volumeEstimate && !offer.priceEstimate ? '≈ ' : '') +
    priceLabel(offer, formatted, comparisonEligible)
  );
}
