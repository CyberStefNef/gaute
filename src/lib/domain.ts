import type { City, CityId, Currency } from './cities';
import {
  offerConditionText,
  offerSchedule,
  scheduleApplies,
  hasOfferExceptions,
  unresolvedOfferApplicability,
} from './offer-schedule';
import { validPriceEstimate } from './price-estimates';
import { restrictedVenue } from './venue-access';
import { validUndatedPrice, validVolumeEstimate } from './serving-evidence';
export type BeerType = { id: string; name: string; aliases: string[] };
export type PriceEstimate = {
  low: number;
  high: number;
  basis: string;
  confidence: 'low' | 'medium';
  sources: string[];
};
export type VolumeEstimate = {
  basis: string;
  confidence: 'low' | 'medium';
  sources: string[];
  alternativesMl: number[];
};
export type Offer = {
  beerTypeId?: string;
  menuBeer?: string;
  id: string;
  beer: string;
  price: number;
  ml: number;
  checkedAt: string;
  condition: string;
  source?: string;
  sourceKind: 'guide' | 'menu' | 'imported';
  sourcePublishedAt?: string;
  sourceObservedAt?: string;
  sourceDateUnknown?: true;
  currency?: Currency;
  priceEstimate?: PriceEstimate;
  volumeEstimate?: VolumeEstimate;
};
export type UnsizedPrice = Omit<Offer, 'ml' | 'priceEstimate' | 'volumeEstimate'> & {
  source: string;
};
export type Venue = {
  city?: CityId;
  id: string;
  name: string;
  address: string;
  latitude: number | null;
  longitude: number | null;
  aliases?: string[];
  googleMapsUrl?: string;
  googlePlaceId?: string;
  access?: {
    type:
      | 'public'
      | 'students'
      | 'members-and-guests'
      | 'private-booking'
      | 'event-admission'
      | 'customers-only'
      | 'not-a-venue'
      | 'unknown';
    source: string;
    checkedAt: string;
    notes: string;
  };
  availability?: {
    status: 'open' | 'temporarily-closed' | 'permanently-closed';
    checkedAt: string;
    source: string;
    notes?: string;
  };
  offers: Offer[];
  unsizedPrices?: UnsizedPrice[];
};
export type Catalogue = {
  cities?: City[];
  fetchedAt: string;
  venues: Venue[];
  source: string;
  beerTypes?: BeerType[];
};
export type PlannedBeer = {
  kind?: 'bar';
  beerCounts?: Record<string, number>;
  id: string;
  venueId: string;
  venue: string;
  beer: string;
  price: number;
  ml: number;
  done: boolean;
  note: string;
  condition: string;
  source?: string;
  sourceKind?: Offer['sourceKind'];
  sourcePublishedAt?: string;
  sourceObservedAt?: string;
  sourceDateUnknown?: true;
  addedAt: string;
  city?: CityId;
  currency?: Currency;
  priceEstimate?: PriceEstimate;
  volumeEstimate?: VolumeEstimate;
};
export const perHalf = (offer: Pick<Offer, 'price' | 'ml'>) => (offer.price * 500) / offer.ml;
const moneyFormatter = new Intl.NumberFormat('nb-NO', { maximumFractionDigits: 1 });
export const money = (value: number) => moneyFormatter.format(value);
// A search checks thousands of offers. Reuse ICU formatters and the last
// clock reading per zone instead of allocating native formatters per offer.
const clocks = new Map<
  string,
  {
    formatter: Intl.DateTimeFormat;
    timestamp?: number;
    value?: { day: number; minute: number };
  }
>();
export function osloClock(date: Date, timeZone = 'Europe/Oslo') {
  let clock = clocks.get(timeZone);
  if (!clock) {
    clock = {
      formatter: new Intl.DateTimeFormat('en-GB', {
        timeZone,
        weekday: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }),
    };
    clocks.set(timeZone, clock);
  }
  const timestamp = date.getTime();
  if (clock.timestamp === timestamp && clock.value) return clock.value;
  const p = clock.formatter.formatToParts(date);
  clock.timestamp = timestamp;
  clock.value = {
    day: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(
      p.find((x) => x.type === 'weekday')!.value,
    ),
    minute:
      Number(p.find((x) => x.type === 'hour')!.value) * 60 +
      Number(p.find((x) => x.type === 'minute')!.value),
  };
  return clock.value;
}
type Applicability = {
  regular: boolean;
  estimated: boolean;
  /** Applies when no clock window is given. */
  untimed: boolean;
  timeZone: string;
  schedule: ReturnType<typeof offerSchedule>;
};
// Everything except the clock depends only on the offer. Catalogue offers are
// immutable and keep their identity, so whole-catalogue scans (each search,
// filter change and minute tick) parse each condition once instead of running
// dozens of regular expressions per offer per scan.
const applicability = new WeakMap<Offer, Applicability | null>();
function offerApplicability(offer: Offer): Applicability | null {
  if (!(offer.price > 0 && offer.ml > 0)) return null;
  if (!validPriceEstimate(offer.priceEstimate, offer.price)) return null;
  if (!validVolumeEstimate(offer.volumeEstimate)) return null;
  if (!validUndatedPrice(offer) || offer.sourceDateUnknown) return null;
  const c = offerConditionText(offer.condition);
  if (unresolvedOfferApplicability(c)) return null;
  if (/sold out|out of stock|slutsald|utsald|utsolgt|udsolgt/.test(c)) return null;
  if (/historical|historic price|current price unconfirmed|historisk|tidigare pris/.test(c))
    return null;
  if (/take.?away|delivery|pick.?up|not ordinary dine.in/.test(c)) return null;
  if (
    /restaurant[- ]only|meal required|food purchase required|student|studerend|studiepris|medlem|vennepris|\b(?:members?|memberships?)\b|nightpay|loyalty|ticket|entry|admission|billet|entr[eé]|inngang|intrade|indgang|aldersgr|\bage\s*\d|\b\d{2}\+|years? old|private|privat|selskab|reserv|booking|gruppe|group|minimum|\bmin\.?\s*\d|season|sasong|sæson|saeson|selected dates?/.test(
      c,
    )
  )
    return null;
  // Exceptions need applicability evidence beyond a weekly clock match.
  if (hasOfferExceptions(c)) return null;
  // A weekday/time match alone cannot resolve a seasonal or dated offer.
  if (
    /januar|februar|march|mars|marts|april|\bmay\b|\bmaj\b|\bmai\b|juni?|july|juli|august|september|october|oktober|november|december|desember|\b\d{4}[-/]\d{1,2}\b|\b\d{1,2}\/\d{1,2}\b/.test(
      c,
    )
  )
    return null;
  // Older clients do not understand estimate metadata. The distinct condition
  // keeps inferred amounts out of their ordinary-price comparisons as well.
  const estimated = !!offer.priceEstimate;
  if (
    estimated &&
    (!/\bordinary service\b/.test(c) || /beer service unconfirmed|access unconfirmed/.test(c))
  )
    return null;
  const regular = /alltid|ingen annen|utenom happy|ordinær|regular/.test(c);
  const schedule = offerSchedule(c);
  if (schedule.unresolved) return null;
  return {
    regular,
    estimated,
    untimed: regular || estimated || /hele apningstiden|til stengetid/.test(c),
    // Standalone offers have no city context. The fallback is CET/CEST, which
    // also matches Hamburg/Berlin; EUR itself does not identify a time zone.
    // GBP is only used in the UK, which keeps Europe/London time.
    timeZone:
      offer.currency === 'SEK'
        ? 'Europe/Stockholm'
        : offer.currency === 'DKK'
          ? 'Europe/Copenhagen'
          : offer.currency === 'GBP'
            ? 'Europe/London'
            : 'Europe/Oslo',
    schedule,
  };
}
// Unknown conditions are deliberately not treated as valid deals.
export function eligible(offer: Offer, date: Date, regularOnly = false): boolean {
  let terms = applicability.get(offer);
  if (terms === undefined) {
    terms = offerApplicability(offer);
    applicability.set(offer, terms);
  }
  if (!terms) return false;
  if (regularOnly && !terms.estimated && !terms.regular) return false;
  const { schedule } = terms;
  if (terms.estimated && regularOnly && schedule.windows.length) return false;
  if (schedule.windows.length) {
    // Time-limited prices still follow the live clock on every evaluation.
    const clock = osloClock(date, terms.timeZone);
    return scheduleApplies(schedule, clock.day, clock.minute);
  }
  return terms.untimed;
}
// Menus suppress older observations. Explicit estimates stay visible as a
// qualified fallback, without reviving the imported/guide records they replaced.
export function authoritativeOffers(venue: Venue): Offer[] {
  if (
    venue.availability?.status === 'temporarily-closed' ||
    venue.availability?.status === 'permanently-closed'
  )
    return [];
  const menu = venue.offers.filter((o) => o.sourceKind === 'menu' && !o.priceEstimate);
  // A menu amount without a quantity cannot inherit a guide's older serving size.
  if (!menu.length && venue.unsizedPrices?.some((price) => price.sourceKind === 'menu')) return [];
  return menu.length ? [...menu, ...venue.offers.filter((o) => o.priceEstimate)] : venue.offers;
}
export function eligibleOffers(venue: Venue, date: Date, regularOnly = false): Offer[] {
  // Showing a restricted venue does not make its prices public walk-in offers.
  if (restrictedVenue(venue)) return [];
  const offers = authoritativeOffers(venue).filter((o) => eligible(o, date, regularOnly));
  const observed = offers.filter((o) => !o.priceEstimate);
  return observed.length ? observed : offers;
}
export function cheapest(
  venue: Venue,
  date: Date,
  regularOnly = false,
  exactHalf = false,
): Offer | undefined {
  return eligibleOffers(venue, date, regularOnly)
    .filter((o) => !exactHalf || (o.ml === 500 && !o.volumeEstimate && !o.priceEstimate))
    .sort((a, b) => perHalf(a) - perHalf(b) || a.price - b.price)[0];
}
export function distanceKm(
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number },
) {
  const r = Math.PI / 180,
    dlat = (b.latitude - a.latitude) * r,
    dlon = (b.longitude - a.longitude) * r;
  const h =
    Math.sin(dlat / 2) ** 2 +
    Math.cos(a.latitude * r) * Math.cos(b.latitude * r) * Math.sin(dlon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}
