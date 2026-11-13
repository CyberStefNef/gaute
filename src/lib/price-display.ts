import { authoritativeOffers, cheapest, eligible, type Offer, type Venue } from './domain';
import {
  hasOfferExceptions,
  offerConditionText,
  offerSchedule,
  unresolvedOfferApplicability,
} from './offer-schedule';
import { membership } from './offer-terms';

const outdated =
  /historical|current price unverified|current price unconfirmed|photo date unknown|applicability unverified|undated|source date unknown/i;
const soldOut = /sold out|out of stock|sluts[åa]ld|uts[åa]ld|utsolgt|udsolgt/i;

/** A source date qualifies an older observation, never today's price. */
export function historicalPriceDate(offer: Offer): string | undefined {
  if (
    offer.priceEstimate ||
    offer.sourceDateUnknown ||
    (offer.sourceKind !== 'menu' && offer.sourceKind !== 'guide') ||
    soldOut.test(offer.condition) ||
    /former operator|previous operator|not applicable|before .*reopening|before .*takeover/i.test(
      offer.condition,
    ) ||
    !/historical|historic price|current price unconfirmed|current price unverified|current price applicability unverified/i.test(
      offer.condition,
    )
  )
    return undefined;
  const date = offer.sourceObservedAt || offer.sourcePublishedAt;
  return date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : undefined;
}

/** Map chips omit the source year; screen readers and cards still state it. */
export function historicalPriceYearLabel(
  offer: Offer,
  t: (key: string, params: { year: string }) => string,
): string {
  const date = historicalPriceDate(offer);
  return date ? t('Price from %{year}. ', { year: date.slice(0, 4) }) : '';
}

/** Context for a venue card, never a substitute for an eligible comparison. */
export function offerForDisplay(venue: Venue, date: Date | null): Offer | undefined {
  const comparable = date ? cheapest(venue, date) : undefined;
  if (comparable) return comparable;
  const offers = authoritativeOffers(venue).filter((offer) => offer.price > 0 && offer.ml > 0);
  const current = offers.filter(
    (offer) =>
      !offer.priceEstimate && !outdated.test(offer.condition) && !soldOut.test(offer.condition),
  );
  // Prefer an ordinary published observation over a cheaper membership quote.
  // Keep original menu order within the same class: this is not a cheapest list.
  return (
    current.find((offer) => !membership.test(offer.condition)) ??
    current[0] ??
    offers
      .filter((offer) => historicalPriceDate(offer))
      .sort((a, b) => historicalPriceDate(b)!.localeCompare(historicalPriceDate(a)!))[0] ??
    offers.find((offer) => offer.priceEstimate) ??
    offers[0]
  );
}

export function priceAvailabilityLabel(offer: Offer, date: Date | null): string | undefined {
  if (date && eligible(offer, date)) return undefined;
  if (outdated.test(offer.condition)) return 'Price needs confirmation';
  if (soldOut.test(offer.condition)) return 'Currently sold out';
  if (
    hasOfferExceptions(offer.condition) ||
    unresolvedOfferApplicability(offer.condition) ||
    offerSchedule(offerConditionText(offer.condition)).unresolved
  )
    return 'Check access and availability';
  const access =
    /student|members?|medlem|admission|ticket|entry|private|booking|reserv|season|access|unconfirmed|unverified|take.?away|delivery|pick.?up/i;
  if (offer.priceEstimate || access.test(offer.condition)) return 'Check access and availability';
  if (
    /monday|tuesday|wednesday|thursday|friday|saturday|sunday|mandag|tirsdag|onsdag|torsdag|fredag|lordag|lørdag|sondag|søndag|happy.?hour|before|after|until|\b\d{1,2}[:.]\d{2}\b/i.test(
      offer.condition,
    )
  )
    return 'Not available now';
  return 'Check access and availability';
}
